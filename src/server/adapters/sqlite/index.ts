import "server-only";
import type { BrowseResult, Cell, ResultColumn } from "@/shared/browse";
import type { ConnectionReport } from "@/shared/connection";
import { isView, type DatabaseSnapshot, type TableMeta } from "@/shared/metadata";
import type { QueryResult } from "@/shared/query";
import { classify, qualified, stripComments } from "@/shared/sql";
import { AppError } from "../../http/errors";
import type { ConnectionSecrets, DatabaseAdapter } from "../types";
import { viewQuery } from "./ddl";
import { toConnectionError, toQueryError } from "./errors";
import { SqliteExecutor, type RawResult } from "./executor";
import { listFiles, locate } from "./files";
import { introspectSqlite } from "./introspect";
import { SelectBuilder, short } from "./statements";
import { describe, flag } from "./values";

const CELL_LIMIT = 1_000;
const RESULT_CELL_LIMIT = 100_000;
const EXPORT_BATCH = 1_000;
const EXPORT_ROW_CAP = 1_000_000;
/** Statements whose number of changed rows is worth reporting. */
const COUNTED = new Set(["insert", "update", "delete", "replace", "with"]);

const conditions = (table: TableMeta, spec: { filters: Parameters<SelectBuilder["filter"]>[0][]; search: string }) => {
  const q = new SelectBuilder(table);
  spec.filters.forEach((f) => q.filter(f));
  q.search(spec.search);
  return q;
};
const columnsOf = (columns: TableMeta["columns"]): ResultColumn[] => columns.map((c) => ({ name: c.name, type: c.type, family: c.family }));
const withFlags = (columns: ResultColumn[], rows: Cell[][]) =>
  columns.some((c) => c.family === "boolean") ? rows.map((row) => row.map((cell, i) => (columns[i].family === "boolean" ? flag(cell) : cell))) : rows;

export class SqliteAdapter implements DatabaseAdapter {
  readonly engine = "sqlite";

  constructor(private readonly executor: SqliteExecutor) {}

  async probe(): Promise<ConnectionReport> {
    const started = performance.now();
    try {
      return await this.executor.session({ timeoutMs: 8_000, mode: "read" }, async (s) => {
        const [[version]] = await s.query("SELECT sqlite_version()");
        const pinged = performance.now();
        // Reads the file for real. The version alone comes from the program.
        await s.query("SELECT count(*) FROM sqlite_schema");
        // There is no user to be careful about: Quarry opens the file read-only unless a write was confirmed.
        return { state: "connected", message: "Connected.", latencyMs: Math.max(1, Math.round(performance.now() - pinged)), version, encrypted: null, canWrite: null };
      });
    } catch (error) {
      const mapped = toConnectionError(error);
      return { state: mapped.extra.state ?? "failed", message: mapped.message, latencyMs: Math.round(performance.now() - started), version: null, encrypted: null, canWrite: null };
    }
  }

  introspect() {
    return this.guard(async () => {
      const { files } = await listFiles();
      const snapshot = await this.executor.session({ timeoutMs: 45_000, mode: "read" }, async (s) => {
        const [[version]] = await s.query("SELECT sqlite_version()");
        return introspectSqlite(s, version!, files.map((f) => ({ ...f, current: f.name === s.file.name })));
      });
      await this.describeViews(snapshot);
      return snapshot;
    });
  }

  /** SQLite can't say what type a calculated column has, so a few rows show it. Some views are slow, so there's little time for each. */
  private async describeViews(snapshot: DatabaseSnapshot) {
    const until = Date.now() + 5_000;
    for (const view of snapshot.tables.filter((t) => isView(t.kind) && t.columns.length)) {
      if (Date.now() > until) return;
      const seen = await this.executor.session({ timeoutMs: 1_500, mode: "read" }, (s) => s.run(`SELECT * FROM ${qualified(view.schema, view.name, "sqlite")}`, 50, 200)).catch(() => null);
      if (!seen?.rows.length) continue;
      view.columns.forEach((column, i) => {
        const { type, family } = describe(seen.columns[i], seen.rows.map((r) => r[i]));
        Object.assign(column, { type: column.type === "any" ? type : column.type, family });
      });
    }
  }

  browse: DatabaseAdapter["browse"] = (table, spec) =>
    this.guard(async (): Promise<BrowseResult> => {
      const q = conditions(table, spec);
      const seek = spec.after && !spec.sort.length && q.seekable;
      const display = q.display(spec.sort, `\nLIMIT ${spec.pageSize}${spec.page ? ` OFFSET ${spec.page * spec.pageSize}` : ""};`);
      if (seek) q.after(spec.after!);
      const offset = seek ? 0 : spec.page * spec.pageSize;
      // One extra row tells us whether there is a next page without counting.
      const sql = q.select(table.columns.map((c) => short(c, CELL_LIMIT + 1)).join(", ") || "NULL", spec.sort, `\nLIMIT ${spec.pageSize + 1} OFFSET ${offset}`);
      const started = performance.now();
      const rows = await this.executor.session({ timeoutMs: 20_000, mode: "read" }, (s) => s.query(sql, q.params));
      const durationMs = performance.now() - started;
      const truncated: string[] = [];
      const page = rows.slice(0, spec.pageSize).map((row, r) =>
        row.map((cell, c) => {
          if (cell === null || cell.length <= CELL_LIMIT) return cell;
          truncated.push(`${r}:${c}`);
          return cell.slice(0, CELL_LIMIT);
        }),
      );
      const columns = columnsOf(table.columns);
      return { columns, rows: withFlags(columns, page), hasMore: rows.length > spec.pageSize, durationMs, truncated, sql: display };
    });

  count: DatabaseAdapter["count"] = (table, spec) =>
    this.guard(async () => {
      const filtered = spec.filters.length > 0 || spec.search.trim() !== "";
      const estimate = filtered ? null : table.rowEstimate;
      if (!spec.exact && estimate !== null && estimate > 200_000) return { count: estimate, exact: false };
      const q = conditions(table, spec);
      try {
        const [[total]] = await this.executor.session({ timeoutMs: spec.exact ? 60_000 : 5_000, mode: "read" }, (s) => s.query(q.select("count(*)", null), q.params));
        return { count: Number(total), exact: true };
      } catch (error) {
        // A slow count is not a failure: fall back to the estimate, or to "unknown".
        if (!spec.exact && error instanceof AppError && error.code === "timeout") return { count: estimate, exact: false };
        throw error;
      }
    });

  row: DatabaseAdapter["row"] = (table, key) =>
    this.guard(async () => {
      if (!Object.keys(key).length) throw new AppError("invalid", "A key is required to load one row.");
      const q = new SelectBuilder(table);
      q.key(key);
      const rows = await this.executor.session({ timeoutMs: 10_000, mode: "read" }, (s) => s.query(q.select(table.columns.map((c) => short(c, RESULT_CELL_LIMIT * 10)).join(", "), null, " LIMIT 1"), q.params));
      const columns = columnsOf(table.columns);
      return { columns, row: withFlags(columns, rows)[0] ?? null };
    });

  /** SQLite keeps the statements themselves, comments included. */
  definition: DatabaseAdapter["definition"] = (table) =>
    this.guard(async () => {
      const rows = await this.executor.session({ timeoutMs: 8_000, mode: "read" }, (s) => s.query("SELECT type, sql FROM sqlite_schema WHERE tbl_name = ? AND sql IS NOT NULL ORDER BY type <> 'table', type, name", [table.name]));
      if (isView(table.kind)) return rows.length ? `${viewQuery(rows[0][1]!).replace(/;?\s*$/, "")};` : null;
      return rows.length ? rows.map((r) => `${r[1]!.replace(/;?\s*$/, "")};`).join("\n\n") : null;
    });

  async *stream(...[table, spec, signal]: Parameters<DatabaseAdapter["stream"]>): ReturnType<DatabaseAdapter["stream"]> {
    const q = conditions(table, spec);
    const chosen = spec.columns?.length ? spec.columns.map((c) => q.column(c)) : table.columns;
    const columns = columnsOf(chosen);
    const sql = q.select(chosen.map((c) => short(c, RESULT_CELL_LIMIT * 100)).join(", "), spec.sort, `\nLIMIT ${EXPORT_ROW_CAP}`);

    // The session must stay open while the consumer pulls, so batches are handed over one at a time.
    type Batch = { rows: Cell[][] } | null;
    let deliver!: (b: Batch) => void, reject!: (e: unknown) => void, resume: () => void = () => {};
    let next = new Promise<Batch>((res, rej) => { deliver = res; reject = rej; });
    let stopped = false;
    const running = this.executor
      .session({ timeoutMs: 10 * 60_000, mode: "read", signal }, async (s) => {
        for await (const rows of s.stream(sql, q.params, EXPORT_BATCH)) {
          const wait = new Promise<void>((r) => { resume = r; });
          deliver({ rows });
          await wait;
          if (stopped) return;
        }
        deliver(null);
      })
      .catch((e) => { try { reject(toQueryError(e)); } catch (unknown) { reject(unknown); } });
    try {
      for (;;) {
        const batch = await next;
        if (!batch) return;
        next = new Promise<Batch>((res, rej) => { deliver = res; reject = rej; });
        next.catch(() => {});
        yield { columns, rows: withFlags(columns, batch.rows) };
        resume();
      }
    } finally {
      stopped = true;
      resume();
      await running;
    }
  }

  async execute(...[spec, signal]: Parameters<DatabaseAdapter["execute"]>): Promise<QueryResult> {
    const kind = classify(spec.sql, "sqlite");
    if (!stripComments(spec.sql, "sqlite").trim()) throw new AppError("query", "There is no statement to run.");
    if (spec.sql.includes("\0")) throw new AppError("query", "The statement contains a character that SQLite can't read.");
    if (kind.verb === "attach" || kind.verb === "detach") throw new AppError("write_blocked", "ATTACH would open another file on the server, so Quarry doesn't run it. Add that file as a connection of its own.");
    // The full path says how the server's disk is laid out, which is nobody's business here.
    if (/database_list/i.test(spec.sql)) throw new AppError("query", "PRAGMA database_list shows where the file is on the server, so it isn't available here.");
    if (spec.mode === "read" && !kind.readOnly) {
      throw new AppError("write_blocked", kind.verb === "pragma" ? "This PRAGMA can change something, so it isn't allowed in read-only mode."
        : kind.verb && !["select", "with", "values"].includes(kind.verb) ? `${kind.verb.toUpperCase()} isn't allowed in read-only mode.` : "Only statements that read are allowed in read-only mode.");
    }
    try {
      return await this.executor.session({ timeoutMs: spec.timeoutMs, mode: spec.mode, signal }, async (s) => {
        const started = performance.now();
        const result = await s.run(spec.sql, spec.limit + 1, RESULT_CELL_LIMIT);
        const durationMs = performance.now() - started;
        const plan = isPlan(result) ? drawPlan(result.rows) : null;
        const rows = plan ?? result.rows.slice(0, spec.limit);
        const columns: ResultColumn[] = plan ? [{ name: "QUERY PLAN", type: "text", family: "text" }] : result.columns.map((c, i) => describe(c, rows.map((r) => r[i])));
        return {
          columns, rows: withFlags(columns, rows), limited: result.rows.length > spec.limit, durationMs,
          command: kind.cursorable ? "SELECT" : kind.verb.toUpperCase(), affected: !kind.readOnly && COUNTED.has(kind.verb) ? result.affected : null,
        };
      });
    } catch (error) {
      throw toQueryError(error, spec.sql);
    }
  }

  /** Files are only open while a statement runs, so there's nothing to close. */
  async close() {}

  private async guard<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      throw toQueryError(error);
    }
  }
}

const isPlan = ({ columns }: RawResult) => columns.map((c) => c.name).join() === "id,parent,notused,detail";

/** EXPLAIN QUERY PLAN answers with numbered steps. Drawn as a tree they are easier to follow. */
function drawPlan(steps: Cell[][]): Cell[][] {
  const lines: Cell[][] = [];
  const add = (parent: string, depth: number) => {
    for (const [id, above, , detail] of steps) {
      if (above !== parent) continue;
      lines.push([`${"  ".repeat(depth)}${depth ? "-> " : ""}${detail}`]);
      add(id!, depth + 1);
    }
  };
  add("0", 0);
  return lines;
}

export const createSqliteAdapter = async (secrets: ConnectionSecrets): Promise<DatabaseAdapter> => {
  // Fails here rather than at the first query when the file isn't there.
  const { name } = await locate(secrets.database);
  return new SqliteAdapter(new SqliteExecutor(name));
};
