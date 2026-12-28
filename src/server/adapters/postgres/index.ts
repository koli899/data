import "server-only";
import type { BrowseResult, Cell, ResultColumn } from "@/shared/browse";
import type { ConnectionReport } from "@/shared/connection";
import { isView, type TableMeta, type TypeFamily } from "@/shared/metadata";
import type { QueryResult } from "@/shared/query";
import { classify, qualified, quoteIdent } from "@/shared/sql";
import { AppError } from "../../http/errors";
import type { ConnectionSecrets, DatabaseAdapter } from "../types";
import { toConnectionError, toQueryError } from "./errors";
import { createPoolExecutor, type PgExecutor, type PgSession, type RawResult } from "./executor";
import { introspectPostgres, typeFamily } from "./introspect";
import { isUnbounded, SelectBuilder } from "./statements";

const CELL_LIMIT = 1_000;
const RESULT_CELL_LIMIT = 100_000;
const EXPORT_BATCH = 1_000;
export const EXPORT_ROW_CAP = 1_000_000;
const DECLARE = "DECLARE quarry_cursor NO SCROLL CURSOR FOR ";

const BOOL_OID = 16;

export class PostgresAdapter implements DatabaseAdapter {
  readonly engine = "postgres" as const;
  private readonly types = new Map<number, { type: string; family: TypeFamily }>();

  constructor(private readonly executor: PgExecutor) {}

  async probe(): Promise<ConnectionReport> {
    const started = performance.now();
    try {
      return await this.executor.session({ timeoutMs: 8_000, mode: "read" }, async (s) => {
        const pinged = performance.now();
        const { rows: [[version, canWrite]] } = await s.query(`
          SELECT current_setting('server_version'),
                 (NOT pg_is_in_recovery() AND current_setting('default_transaction_read_only') = 'off' AND EXISTS (
                   SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE c.relkind IN ('r','p') AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
                     AND has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE')))::text`);
        return {
          state: "connected", message: "Connected.", latencyMs: Math.max(1, Math.round(performance.now() - pinged)),
          version: version?.split(" ")[0] ?? null, encrypted: this.executor.encrypted, canWrite: canWrite === "true",
        };
      });
    } catch (error) {
      const mapped = toConnectionError(error);
      return {
        state: mapped.extra.state ?? "failed", message: mapped.message, latencyMs: Math.round(performance.now() - started),
        version: null, encrypted: null, canWrite: null,
      };
    }
  }

  introspect() {
    return this.guard(() => this.executor.session({ timeoutMs: 45_000, mode: "read" }, introspectPostgres));
  }

  browse: DatabaseAdapter["browse"] = (table, spec) =>
    this.guard(async (): Promise<BrowseResult> => {
      const q = new SelectBuilder(table);
      spec.filters.forEach((f) => q.filter(f));
      q.search(spec.search);
      const seek = spec.after && !spec.sort.length;
      const display = q.display(`${q.orderBy(spec.sort)}\nLIMIT ${spec.pageSize}${spec.page ? ` OFFSET ${spec.page * spec.pageSize}` : ""};`);
      if (seek) q.after(spec.after!);
      const select = table.columns
        .map((c) => (isUnbounded(c.family) ? `left(${quoteIdent(c.name)}::text, ${CELL_LIMIT + 1})` : `${quoteIdent(c.name)}::text`))
        .join(", ");
      const offset = seek ? 0 : spec.page * spec.pageSize;
      // One extra row tells us whether there is a next page without counting.
      const sql = `SELECT ${select || "NULL"}\n${q.from}${q.orderBy(spec.sort)}\nLIMIT ${spec.pageSize + 1} OFFSET ${offset}`;
      const started = performance.now();
      const { rows } = await this.executor.session({ timeoutMs: 20_000, mode: "read" }, async (s) => {
        await s.query("SELECT set_config('synchronize_seqscans', 'off', true)");
        return s.query(sql, q.params);
      });
      const durationMs = performance.now() - started;
      const hasMore = rows.length > spec.pageSize;
      const truncated: string[] = [];
      const page = rows.slice(0, spec.pageSize).map((row, r) =>
        row.map((cell, c) => {
          if (cell === null || cell.length <= CELL_LIMIT) return cell;
          truncated.push(`${r}:${c}`);
          return cell.slice(0, CELL_LIMIT);
        }),
      );
      return { columns: columnsOf(table), rows: page, hasMore, durationMs, truncated, sql: display };
    });

  count: DatabaseAdapter["count"] = (table, spec) =>
    this.guard(async () => {
      const filtered = spec.filters.length > 0 || spec.search.trim() !== "";
      const estimate = filtered ? null : table.rowEstimate;
      if (!spec.exact && estimate !== null && estimate > 200_000) return { count: estimate, exact: false };
      const q = new SelectBuilder(table);
      spec.filters.forEach((f) => q.filter(f));
      q.search(spec.search);
      try {
        const { rows } = await this.executor.session({ timeoutMs: spec.exact ? 60_000 : 5_000, mode: "read" }, (s) =>
          s.query(`SELECT count(*)::text ${q.from}`, q.params));
        return { count: Number(rows[0][0]), exact: true };
      } catch (error) {
        // A slow count is not a failure: fall back to the estimate, or to "unknown".
        if (!spec.exact && (error as { code?: string }).code === "57014") return { count: estimate, exact: false };
        throw error;
      }
    });

  row: DatabaseAdapter["row"] = (table, key) =>
    this.guard(async () => {
      const q = new SelectBuilder(table);
      const names = Object.keys(key);
      if (!names.length) throw new AppError("invalid", "A key is required to load one row.");
      for (const column of names) q.filter({ column, op: "eq", value: key[column] });
      const select = table.columns.map((c) => `left(${quoteIdent(c.name)}::text, ${RESULT_CELL_LIMIT * 10})`).join(", ");
      const { rows } = await this.executor.session({ timeoutMs: 10_000, mode: "read" }, (s) => s.query(`SELECT ${select} ${q.from} LIMIT 1`, q.params));
      return { columns: columnsOf(table), row: rows[0] ?? null };
    });

  definition: DatabaseAdapter["definition"] = (table) =>
    this.guard(async () => {
      // Postgres has no function that prints a table.
      if (!isView(table.kind)) return null;
      const { rows } = await this.executor.session({ timeoutMs: 8_000, mode: "read" }, (s) =>
        s.query("SELECT pg_get_viewdef($1::regclass, true)", [qualified(table.schema, table.name)]));
      return rows[0]?.[0] ?? null;
    });

  async *stream(...[table, spec, signal]: Parameters<DatabaseAdapter["stream"]>): ReturnType<DatabaseAdapter["stream"]> {
    const q = new SelectBuilder(table);
    spec.filters.forEach((f) => q.filter(f));
    q.search(spec.search);
    const chosen = spec.columns?.length ? spec.columns.map((c) => q.column(c)) : table.columns;
    const columns = chosen.map((c) => ({ name: c.name, type: c.type, family: c.family }));
    const sql = `${DECLARE}SELECT ${chosen.map((c) => `${quoteIdent(c.name)}::text`).join(", ")} ${q.from}${q.orderBy(spec.sort)} LIMIT ${EXPORT_ROW_CAP}`;

    // The session callback must stay open while the consumer pulls, so batches are handed over one at a time.
    type Batch = { rows: Cell[][]; done: boolean };
    let deliver!: (b: Batch) => void, reject!: (e: unknown) => void, resume: () => void = () => {};
    let next = new Promise<Batch>((res, rej) => { deliver = res; reject = rej; });
    let stopped = false;
    const running = this.executor
      .session({ timeoutMs: 10 * 60_000, mode: "read", signal }, async (s) => {
        await s.query(sql, q.params);
        for (;;) {
          const { rows } = await s.query(`FETCH FORWARD ${EXPORT_BATCH} FROM quarry_cursor`);
          const wait = new Promise<void>((r) => { resume = r; });
          const done = rows.length < EXPORT_BATCH;
          deliver({ rows, done });
          if (done) return;
          await wait;
          if (stopped) return;
        }
      })
      .catch((e) => reject(toQueryError(e)));
    try {
      for (;;) {
        const batch = await next;
        next = new Promise<Batch>((res, rej) => { deliver = res; reject = rej; });
        next.catch(() => {});
        yield { columns, rows: batch.rows };
        if (batch.done) return;
        resume();
      }
    } finally {
      stopped = true;
      resume();
      await running;
    }
  }

  async execute(...[spec, signal]: Parameters<DatabaseAdapter["execute"]>): Promise<QueryResult> {
    const kind = classify(spec.sql);
    if (spec.mode === "read" && !kind.readOnly) {
      throw new AppError("write_blocked", kind.verb
        ? `${kind.verb.toUpperCase()} isn't allowed in read-only mode.`
        : "Only read statements are allowed in read-only mode.");
    }
    const useCursor = kind.cursorable;
    const offset = useCursor ? DECLARE.length : 0;
    try {
      return await this.executor.session({ timeoutMs: spec.timeoutMs, mode: spec.mode, signal }, async (s) => {
        const started = performance.now();
        let result: RawResult;
        if (useCursor) {
          // A SELECT may call functions that write, so write mode gets a normal transaction.
          if (spec.mode === "write") await s.query("BEGIN");
          await s.query(DECLARE + spec.sql);
          result = await s.query(`FETCH FORWARD ${spec.limit + 1} FROM quarry_cursor`);
          if (spec.mode === "write") await s.query("COMMIT");
        } else {
          result = await s.query(spec.sql);
        }
        const durationMs = performance.now() - started;
        const limited = result.rows.length > spec.limit;
        const bools = new Set(result.fields.flatMap((f, i) => (f.oid === BOOL_OID ? [i] : [])));
        const rows = result.rows.slice(0, spec.limit).map((row) =>
          row.map((cell, i) => (cell === null ? null : bools.has(i) ? (cell === "t" ? "true" : cell === "f" ? "false" : cell) : cell.slice(0, RESULT_CELL_LIMIT))));
        return {
          columns: await this.describe(s, result.fields),
          rows, limited, durationMs,
          command: useCursor ? "SELECT" : result.command,
          affected: useCursor || !["INSERT", "UPDATE", "DELETE", "MERGE"].includes(result.command) ? null : result.rowCount,
        };
      });
    } catch (error) {
      throw toQueryError(error, spec.sql, offset);
    }
  }

  close() {
    return this.executor.close();
  }

  /** Result sets only carry type ids. Look up names once and remember them. */
  private async describe(session: PgSession, fields: RawResult["fields"]): Promise<ResultColumn[]> {
    const unknown = [...new Set(fields.map((f) => f.oid))].filter((oid) => !this.types.has(oid));
    if (unknown.length) {
      const { rows } = await session.query(
        `SELECT oid::text, format_type(oid, NULL), typcategory::text, typtype::text, typname::text FROM pg_type WHERE oid IN (${unknown.map((o) => Number(o)).join(",")})`);
      for (const [oid, type, category, kind, name] of rows) this.types.set(Number(oid), { type: type!, family: typeFamily(category!, kind!, name!) });
    }
    return fields.map((f) => ({ name: f.name, ...(this.types.get(f.oid) ?? { type: "unknown", family: "other" as const }) }));
  }

  private async guard<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      throw toQueryError(error);
    }
  }
}

const columnsOf = (table: TableMeta): ResultColumn[] => table.columns.map((c) => ({ name: c.name, type: c.type, family: c.family }));

export const createPostgresAdapter = async (secrets: ConnectionSecrets): Promise<DatabaseAdapter> =>
  new PostgresAdapter(await createPoolExecutor(secrets));
