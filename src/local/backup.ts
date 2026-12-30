import type { Extension, PGlite } from "@electric-sql/pglite";
import type { PgExecutor, PgSession, RawResult } from "@/server/adapters/postgres/executor";
import { AppError } from "@/server/http/errors";
import type { SkippedStep } from "@/shared/local";
import { isGzip, isPointless, isUtf16, readDump, refusal } from "./dump";

/** The ones PGlite comes with that a database is likely to use. The build script copies the same list. */
export const EXTENSIONS = ["btree_gin", "btree_gist", "citext", "cube", "earthdistance", "fuzzystrmatch", "hstore", "intarray", "isn", "ltree", "pg_trgm", "pgcrypto", "seg", "tablefunc", "unaccent", "uuid-ossp"];
export const extensionsAt = (names: string[], place: (name: string) => URL): Record<string, Extension> =>
  Object.fromEntries(names.map((name) => [name, { name, setup: async () => ({ bundlePath: place(name) }) }]));
export const extensionsIn = (text: string) =>
  [...new Set([...text.matchAll(/^\s*create\s+extension\s+(?:if\s+not\s+exists\s+)?"?([\w-]+)"?/gim)].map((m) => m[1]))].filter((name) => EXTENSIONS.includes(name));

const MAX_BYTES = 200_000_000;

/** The text of a backup file, whichever way it was written. */
export async function readBackup(file: Blob): Promise<string> {
  const tooLarge = () => new AppError("invalid", "This backup is larger than 200 MB, which is more than a browser tab can hold. Choose “On this computer” to see the live database instead.");
  let blob = file;
  let head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
  if (isGzip(head)) {
    let size = 0;
    const counted = file.stream().pipeThrough(new DecompressionStream("gzip")).pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(part, out) { if ((size += part.length) > MAX_BYTES) out.error(tooLarge()); else out.enqueue(part); },
    }));
    blob = await new Response(counted).blob().catch((error) => { throw error instanceof AppError ? error : new AppError("invalid", "This file is compressed, but it's damaged or incomplete."); });
    head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
  }
  if (blob.size > MAX_BYTES) throw tooLarge();
  const problem = refusal(head);
  if (problem) throw new AppError("invalid", problem);
  return new TextDecoder(isUtf16(head) ? "utf-16le" : "utf-8").decode(await blob.arrayBuffer());
}

const BATCH = 400, BATCH_CHARS = 2_000_000, SHOWN = 20;
/** Every new database has these already. */
const THERE_ALREADY = new Set(["42P06", "42710"]);

/**
 * Runs a backup step by step. One that fails is left out and reported: a missing extension
 * shouldn't keep someone from seeing the other forty tables.
 */
export async function loadBackup(db: PGlite, text: string, onProgress: (share: number) => void): Promise<{ skipped: SkippedStep[]; more: number }> {
  const skipped: SkippedStep[] = [];
  let more = 0;
  const report = (sql: string, error: unknown) => {
    const { code, message } = error as { code?: string; message?: string };
    if ((code && THERE_ALREADY.has(code)) || /^\s*set\s/i.test(sql)) return;
    if (skipped.length < SHOWN) skipped.push({ sql: sql.trim().replace(/\s+/g, " ").slice(0, 160), reason: message ?? "Unknown error" });
    else more++;
  };
  const run = async (sql: string) => { try { await db.exec(sql); } catch (error) { report(sql, error); } };

  // Rows can come before the rows they point at, and triggers already ran when these rows were first written.
  await db.exec("SET session_replication_role = replica");
  let waiting: string[] = [], size = 0;
  const flush = async () => {
    const batch = waiting;
    waiting = [];
    size = 0;
    if (!batch.length) return;
    // All of them or none, so nothing runs twice when they have to go one by one.
    try { await db.exec(`${batch.join(";\n")};`); } catch { for (const sql of batch) await run(sql); }
  };
  const databases = new Set<string>();
  for (const step of readDump(text)) {
    if (step.sql[0] === "\\") {
      const other = /^\\c(?:onnect)?\s+(?:-reuse-previous=\w+\s+)?(.+)$/.exec(step.sql)?.[1];
      if (other && databases.add(other).size > 1) throw new AppError("invalid", "This backup holds more than one database. Make one of a single database: pg_dump your-database > backup.sql");
      continue;
    }
    if (isPointless(step.sql)) continue;
    if (step.rows !== undefined) {
      await flush();
      try { if (step.rows) await db.query(step.sql.replace(/\bfrom\s+stdin\b/i, "FROM '/dev/blob'"), [], { blob: new Blob([step.rows]) }); } catch (error) { report(step.sql, error); }
      onProgress(step.end / text.length);
      continue;
    }
    waiting.push(step.sql);
    size += step.sql.length;
    if (waiting.length >= BATCH || size > BATCH_CHARS) { await flush(); onProgress(step.end / text.length); }
  }
  await flush();
  await db.exec("SET session_replication_role = DEFAULT");
  await db.exec("DISCARD ALL");
  const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'");
  if (!rows[0].n) throw new AppError("invalid", skipped.length ? `No table could be made from this file. The first problem was: ${skipped[0].reason}` : "There are no tables in this file. Choose a backup in plain SQL: pg_dump your-database > backup.sql");
  // Without statistics there are no row counts to show.
  await db.exec("ANALYZE");
  return { skipped, more };
}

/** PGlite turns values into JavaScript numbers and dates, which can't hold all of them. This keeps the text. */
export function keepText(db: PGlite) {
  const identity = (v: unknown) => v as string;
  const { parsers, serializers } = db as unknown as Record<"parsers" | "serializers", Record<string, (v: unknown) => string>>;
  for (const oid of Object.keys(parsers)) parsers[oid] = identity;
  for (const oid of Object.keys(serializers)) serializers[oid] = identity;
  return db;
}

/** A copy behind the same interface as a network connection. It has one session, so callers wait for each other. */
export class CopyExecutor implements PgExecutor {
  readonly encrypted = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly db: PGlite) {}

  session: PgExecutor["session"] = (options, run) => {
    const task = this.queue.then(async () => {
      if (options.mode === "write") throw new AppError("write_blocked", "A copy can only be read.");
      if (options.signal?.aborted) throw new AppError("cancelled", "Query cancelled.");
      const query = async (text: string, params?: string[]): Promise<RawResult> => {
        const r = await this.db.query(text, params ?? [], { rowMode: "array" });
        return { fields: r.fields.map((f) => ({ name: f.name, oid: f.dataTypeID })), rows: r.rows as unknown as RawResult["rows"], command: r.command ?? "", rowCount: r.rowCount ?? null };
      };
      const session: PgSession = { query };
      await query("BEGIN TRANSACTION READ ONLY");
      try {
        await query("SELECT 1"); // Takes a snapshot, after which the transaction can't become writable.
        return await run(session);
      } finally {
        await query("ROLLBACK").catch(() => {});
        await query("DISCARD ALL").catch(() => {});
      }
    });
    this.queue = task.catch(() => {});
    return task;
  };

  async close() {
    /* The page ends the whole worker instead. */
  }
}
