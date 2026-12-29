import "server-only";
import type { BrowseResult, ExportSpec, ResultColumn } from "@/shared/browse";
import type { ConnectionReport } from "@/shared/connection";
import type { TableMeta } from "@/shared/metadata";
import { classifyCommand, isMethod, mainCall, READ_COMMANDS, WRITE_COMMANDS } from "@/shared/mongo/classify";
import { parseCommand } from "@/shared/mongo/parse";
import type { QueryResult } from "@/shared/query";
import { AppError } from "../../http/errors";
import type { ConnectionSecrets, DatabaseAdapter, ExportBatch } from "../types";
import { definitionText } from "./ddl";
import { needsLogin, toConnectionError, toQueryError } from "./errors";
import { MongoExecutor, type MongoSession } from "./executor";
import { drawPlan } from "./explain";
import { introspectMongo } from "./introspect";
import { runCommand } from "./run";
import { all, FindBuilder, keyValues } from "./statements";
import { Sheet, toJsonText, type Doc } from "./values";

const CELL_LIMIT = 1_000;
const RESULT_CELL_LIMIT = 100_000;
/** Characters of one answer. Documents can be megabytes each, and all of this goes to the browser. */
const RESULT_LIMIT = 24_000_000;
const EXPORT_BATCH = 1_000, EXPORT_BATCH_SIZE = 4_000_000;
const EXPORT_ROW_CAP = 1_000_000;
const CHANGES = ["insert", "update", "remove", "createCollection", "createIndex", "dropCollection", "collMod"];

type Conditions = { filters: ExportSpec["filters"]; search: string };
const conditions = (table: TableMeta, spec: Conditions) => {
  const q = new FindBuilder(table);
  spec.filters.forEach((f) => q.filter(f));
  q.search(spec.search);
  return q;
};
/** The grid shows whole fields. What's inside them has no column of its own. */
const topLevel = (table: TableMeta): ResultColumn[] => table.columns.filter((c) => !c.nested).map((c) => ({ name: c.name, type: c.type, family: c.family }));

export class MongoAdapter implements DatabaseAdapter {
  readonly engine = "mongodb";

  constructor(private readonly executor: MongoExecutor) {}

  async probe(): Promise<ConnectionReport> {
    const started = performance.now();
    try {
      const { version, encrypted, authSource } = await this.executor.about();
      return await this.executor.session({ timeoutMs: 8_000 }, async (s) => {
        const pinged = performance.now();
        await s.command({ ping: 1 });
        const latencyMs = Math.max(1, Math.round(performance.now() - pinged));
        const [names, status] = await Promise.all([
          // Without the right to list all databases, the server names those this user can read.
          s.command({ listDatabases: 1, nameOnly: true }).then((r) => (r.databases as { name: string }[]).map((d) => d.name).filter((n) => !["admin", "local", "config"].includes(n)), (error) => {
            // A ping is answered before anyone has signed in, so this is where a missing login shows.
            if (needsLogin(error)) throw error;
            return null;
          }),
          s.command({ connectionStatus: 1, showPrivileges: true }).then((r) => r.authInfo as { authenticatedUsers?: unknown[]; authenticatedUserPrivileges?: { resource: { db?: string; anyResource?: boolean }; actions: string[] }[] }, () => null),
        ]);
        const { database } = this.executor;
        const about = { latencyMs, version, encrypted, ...(authSource ? { authSource } : {}) };
        if (!database || (names && !names.includes(database) && !["admin", "local", "config"].includes(database))) {
          const near = names?.find((n) => n.toLowerCase() === database.toLowerCase());
          return {
            ...about, state: "database_missing", canWrite: null, databases: names ?? [],
            message: !database ? (names?.length ? "Connected. Choose which database to open." : "Connected, but this server has no databases yet. MongoDB makes one when the first document is saved.")
              : near ? `There's no database “${database}” here, but there is one called “${near}”. Capitals matter.` : `There's no database “${database}” on this server${names?.length ? ". These are there:" : ", or this user can't see it."}`,
          };
        }
        const rights = status?.authenticatedUserPrivileges ?? [];
        const canWrite = status === null ? null : status.authenticatedUsers?.length === 0 ? true
          : rights.some((p) => (p.resource.anyResource || p.resource.db === "" || p.resource.db === database) && p.actions.some((a) => CHANGES.includes(a)));
        return { ...about, state: "connected", message: "Connected.", canWrite };
      });
    } catch (error) {
      const mapped = toConnectionError(error);
      return { state: mapped.extra.state ?? "failed", message: mapped.message, latencyMs: Math.round(performance.now() - started), version: null, encrypted: null, canWrite: null };
    }
  }

  introspect() {
    return this.guard(async () => {
      const { hello, version } = await this.executor.about();
      return this.executor.session({ timeoutMs: 60_000 }, (s) => introspectMongo(s, this.executor.database, { version, readOnly: !hello.isWritablePrimary && hello.msg !== "isdbgrid" }));
    });
  }

  browse: DatabaseAdapter["browse"] = (table, spec) =>
    this.guard(async (): Promise<BrowseResult> => {
      const q = conditions(table, spec), skip = spec.page * spec.pageSize;
      const sql = q.display(spec.sort, skip, spec.pageSize);
      const started = performance.now();
      const sheet = new Sheet(CELL_LIMIT, topLevel(table));
      let hasMore = false;
      await this.executor.session({ timeoutMs: 20_000 }, async (s) => {
        const last = spec.after && !spec.sort.length && table.primaryKey.length ? await this.storedKey(s, table, spec.after[0]) : null;
        // Compared as an expression, because $gt alone only looks at ids of the same type.
        const filter = last ? all([q.filters, { $expr: { $gt: ["$_id", { $literal: last._id }] } }]) : q.filters;
        // One extra document tells us whether there is a next page without counting.
        const docs = s.db().collection<Doc>(table.name).find(filter, { ...s.options, sort: q.order(spec.sort) as Record<string, 1 | -1>, skip: last ? 0 : skip, limit: spec.pageSize + 1, allowDiskUse: true });
        for await (const doc of docs) {
          if (sheet.length === spec.pageSize) hasMore = true;
          else sheet.add(doc);
        }
      });
      return { ...sheet.finish(), hasMore, durationMs: performance.now() - started, sql };
    });

  /** The _id behind a cell's text. "5" can be a number or text, so it's looked up. Null when it's gone, or when both are there. */
  private async storedKey(s: MongoSession, table: TableMeta, text: string): Promise<Doc | null> {
    const found = await s.db().collection<{ _id: unknown }>(table.name).find({ _id: { $in: keyValues(text) } } as object, { ...s.options, projection: { _id: 1 }, limit: 2 }).toArray();
    return found.length === 1 ? found[0] : null;
  }

  count: DatabaseAdapter["count"] = (table, spec) =>
    this.guard(async () => {
      const filtered = spec.filters.length > 0 || spec.search.trim() !== "";
      const estimate = filtered ? null : table.rowEstimate;
      if (!spec.exact && estimate !== null && estimate > 200_000) return { count: estimate, exact: false };
      const q = conditions(table, spec);
      try {
        const count = await this.executor.session({ timeoutMs: spec.exact ? 60_000 : 5_000 }, (s) => s.db().collection(table.name).countDocuments(q.filters, s.options));
        return { count: Number(count), exact: true };
      } catch (raw) {
        const error = toQueryError(raw);
        // A slow count is not a failure: fall back to the estimate, or to "unknown".
        if (!spec.exact && error.code === "timeout") return { count: estimate, exact: false };
        throw error;
      }
    });

  row: DatabaseAdapter["row"] = (table, key) =>
    this.guard(async () => {
      const entries = Object.entries(key);
      if (!entries.length) throw new AppError("invalid", "A key is required to load one document.");
      const q = new FindBuilder(table);
      for (const [name, text] of entries) { const values = keyValues(text); q.add({ [q.column(name).name]: values.length > 1 ? { $in: values } : values[0] }); }
      const doc = await this.executor.session({ timeoutMs: 10_000 }, (s) => s.db().collection<Doc>(table.name).findOne(q.filters, s.options));
      const sheet = new Sheet(RESULT_CELL_LIMIT * 10, topLevel(table));
      if (doc) sheet.add(doc);
      const { columns, rows } = sheet.finish();
      return { columns, row: rows[0] ?? null };
    });

  /** MongoDB doesn't keep the statements, only what they set. That's enough to write them again. */
  definition: DatabaseAdapter["definition"] = (table) =>
    this.guard(async () =>
      this.executor.session({ timeoutMs: 8_000 }, async (s) => {
        const [info] = (await s.db().listCollections({ name: table.name }, s.options).toArray()) as { type?: string; options?: Doc }[];
        if (!info) return null;
        const indexes = info.type === "view" ? [] : ((await s.db().collection(table.name).listIndexes(s.options).toArray()) as Doc[]);
        return definitionText(table.name, info.type, info.options ?? {}, indexes);
      }));

  async *stream(...[table, spec, signal]: Parameters<DatabaseAdapter["stream"]>): ReturnType<DatabaseAdapter["stream"]> {
    const q = conditions(table, spec);
    const chosen = spec.columns?.map((name) => q.column(name));
    // Only whole fields can be left out by the server. A path would come back inside its parent.
    const projection = chosen ? { ...(chosen.some((c) => c.name === "_id") ? {} : { _id: 0 }), ...Object.fromEntries(chosen.map((c) => [c.name, 1])) } : undefined;
    const known = chosen?.map((c) => ({ name: c.name, type: c.type, family: c.family })) ?? topLevel(table);

    // The session must stay open while the consumer pulls, so batches are handed over one at a time.
    type Batch = ExportBatch | null;
    let deliver!: (b: Batch) => void, reject!: (e: unknown) => void, resume: () => void = () => {};
    let next = new Promise<Batch>((res, rej) => { deliver = res; reject = rej; });
    let stopped = false;
    const running = this.executor
      .session({ timeoutMs: 10 * 60_000, signal }, async (s) => {
        const collection = s.db().collection<Doc>(table.name);
        // A CSV file has its header first, so every field has to be known before the first document is written.
        const columns = spec.format === "csv" && !chosen ? await allFields(s, table, q.filters, known) : known;
        const docs = collection.find(q.filters, { ...s.options, sort: q.order(spec.sort) as Record<string, 1 | -1>, limit: EXPORT_ROW_CAP, allowDiskUse: true, ...(projection ? { projection } : {}) });
        let sheet = new Sheet(RESULT_CELL_LIMIT * 100, columns), json: string[] = [];
        const hand = async () => {
          const { columns: found, rows } = sheet.finish();
          const wait = new Promise<void>((r) => { resume = r; });
          deliver(spec.format === "csv" ? { columns: found.slice(0, columns.length), rows: rows.map((r) => r.slice(0, columns.length)) } : { columns: found, rows, json });
          await wait;
          sheet = new Sheet(RESULT_CELL_LIMIT * 100, columns);
          json = [];
        };
        let sent = false;
        for await (const doc of docs) {
          sheet.add(doc);
          if (spec.format === "json") json.push(toJsonText(doc));
          if (sheet.length < EXPORT_BATCH && sheet.size < EXPORT_BATCH_SIZE) continue;
          await hand();
          sent = true;
          if (stopped) return;
        }
        if (sheet.length || !sent) await hand();
        deliver(null);
      })
      .catch((e) => { try { reject(toQueryError(e)); } catch (unknown) { reject(unknown); } });
    try {
      for (;;) {
        const batch = await next;
        if (!batch) return;
        next = new Promise<Batch>((res, rej) => { deliver = res; reject = rej; });
        next.catch(() => {});
        yield batch;
        resume();
      }
    } finally {
      stopped = true;
      resume();
      await running;
    }
  }

  async execute(...[spec, signal]: Parameters<DatabaseAdapter["execute"]>): Promise<QueryResult> {
    try {
      const command = parseCommand(spec.sql), kind = classifyCommand(command), main = mainCall(command);
      const known = isMethod(command, main.name), refused = /^(run|admin)Command$/.test(main.name) && !READ_COMMANDS.has(kind.verb) && !WRITE_COMMANDS.has(kind.verb);
      // MongoDB has no read-only transactions, so what isn't known to only read is stopped here.
      if (known && !refused && spec.mode === "read" && !kind.readOnly) throw new AppError("write_blocked", kind.verb.startsWith("aggregate $") ? `${kind.verb.slice(10)} saves its result in a collection, so it isn't allowed in read-only mode.` : `${kind.verb} isn't allowed in read-only mode.`);
      return await this.executor.session({ timeoutMs: spec.timeoutMs, signal }, async (s) => {
        const started = performance.now();
        const answer = await runCommand(s, command, main, known, spec.limit + 1);
        const took = () => performance.now() - started, done = { limited: false, command: kind.verb, affected: answer.affected === undefined || answer.affected === null ? null : Number(answer.affected) };
        if (answer.plan) return { ...done, columns: [{ name: "QUERY PLAN", type: "text", family: "text" }], rows: drawPlan(answer.plan), durationMs: took() };
        if (!answer.docs) return { ...done, columns: [], rows: [], durationMs: took() };
        const sheet = new Sheet(RESULT_CELL_LIMIT);
        let limited = false;
        for await (const doc of answer.docs) {
          if (sheet.length >= spec.limit || sheet.size > RESULT_LIMIT) { limited = true; break; }
          sheet.add(doc);
        }
        const { columns, rows, truncated } = sheet.finish();
        for (const at of truncated) { const [r, c] = at.split(":").map(Number); rows[r][c] += "…"; }
        return { ...done, limited, rows, durationMs: took(), columns: columns.length ? columns : [{ name: "_id", type: "", family: "other" }] };
      });
    } catch (raw) {
      const error = toQueryError(raw, spec.sql);
      // Every document is saved on its own here, so stopping halfway leaves what was done.
      if (spec.mode === "write" && (error.code === "timeout" || error.code === "cancelled")) throw new AppError(error.code, `${error.message} Documents that were changed before that stay changed.`, error.extra);
      throw error;
    }
  }

  close() {
    return this.executor.close();
  }

  private async guard<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      throw toQueryError(error);
    }
  }
}

/** Every field name in the documents to export. Sampling could miss one, and its values would then be lost. */
async function allFields(s: MongoSession, table: TableMeta, filter: Doc, known: ResultColumn[]): Promise<ResultColumn[]> {
  const found = await s.db().collection<Doc>(table.name).aggregate<{ _id: string }>([
    { $match: filter }, { $limit: EXPORT_ROW_CAP }, { $project: { f: { $map: { input: { $objectToArray: "$$ROOT" }, in: "$$this.k" } } } }, { $unwind: "$f" }, { $group: { _id: "$f" } }, { $limit: 2_000 },
  ], s.options).toArray();
  const have = new Set(known.map((c) => c.name));
  return [...known, ...found.map((f) => String(f._id)).filter((name) => !have.has(name)).sort().map((name): ResultColumn => ({ name, type: "", family: "other" }))];
}

export const createMongoAdapter = async (secrets: ConnectionSecrets): Promise<DatabaseAdapter> => new MongoAdapter(new MongoExecutor(secrets));
