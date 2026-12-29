import "server-only";
import type { BrowseResult, Cell, ResultColumn } from "@/shared/browse";
import type { ConnectionReport } from "@/shared/connection";
import { isView, type TableMeta } from "@/shared/metadata";
import type { QueryResult } from "@/shared/query";
import { classify, qualified } from "@/shared/sql";
import { AppError, ConnectionError } from "../../http/errors";
import type { ConnectionSecrets, DatabaseAdapter } from "../types";
import { toConnectionError, toQueryError } from "./errors";
import { createPoolExecutor, type MysqlExecutor, type MysqlSession } from "./executor";
import { isOn, MARIADB, MYSQL, type Flavor } from "./flavor";
import { introspectMysql } from "./introspect";
import { asShortText, asText, SelectBuilder } from "./statements";
import { describeField, toCell } from "./values";

const CELL_LIMIT = 1_000;
const RESULT_CELL_LIMIT = 100_000;
const EXPORT_BATCH = 1_000;
const EXPORT_ROW_CAP = 1_000_000;
/** Statements whose number of changed rows is worth reporting. */
const COUNTED = new Set(["insert", "update", "delete", "replace", "with"]);

const conditions = (table: TableMeta, flavor: Flavor, spec: { filters: Parameters<SelectBuilder["filter"]>[0][]; search: string }) => {
  const q = new SelectBuilder(table, flavor);
  spec.filters.forEach((f) => q.filter(f));
  q.search(spec.search);
  return q;
};

/** Whether this user could change data, going by its grants. Used to suggest a read-only user. */
async function canWrite(s: MysqlSession, flavor: Flavor): Promise<boolean> {
  const [[readOnly, roles]] = await s.query("SELECT @@GLOBAL.read_only, CURRENT_ROLE()");
  if (isOn(readOnly)) return false;
  const grants = await s.query(flavor.grants(roles));
  return grants.some(([grant]) => /\b(ALL PRIVILEGES|INSERT|UPDATE|DELETE)\b/.test(grant!.split(" ON ")[0]));
}

/** Serves MySQL and MariaDB. */
export class MysqlAdapter implements DatabaseAdapter {
  readonly engine;

  constructor(private readonly executor: MysqlExecutor, private readonly flavor: Flavor) {
    this.engine = flavor.engine;
  }

  async probe(): Promise<ConnectionReport> {
    const started = performance.now();
    try {
      return await this.executor.session({ timeoutMs: 8_000, mode: "read" }, async (s) => {
        const pinged = performance.now();
        await s.query("SELECT 1");
        const latencyMs = Math.max(1, Math.round(performance.now() - pinged));
        return { state: "connected", message: "Connected.", latencyMs, version: this.executor.version, encrypted: this.executor.encrypted, canWrite: await canWrite(s, this.flavor) };
      });
    } catch (error) {
      const mapped = toConnectionError(error);
      return {
        state: mapped.extra.state ?? "failed", message: mapped.message, latencyMs: Math.round(performance.now() - started),
        version: null, encrypted: null, canWrite: null, ...(mapped instanceof ConnectionError && mapped.actual ? { actual: mapped.actual } : {}),
      };
    }
  }

  introspect() {
    return this.guard(() => this.executor.session({ timeoutMs: 45_000, mode: "read" }, (s) => introspectMysql(s, this.flavor, this.executor.version)));
  }

  browse: DatabaseAdapter["browse"] = (table, spec) =>
    this.guard(async (): Promise<BrowseResult> => {
      const q = conditions(table, this.flavor, spec);
      const seek = spec.after && !spec.sort.length;
      const display = q.display(spec.sort, `\nLIMIT ${spec.pageSize}${spec.page ? ` OFFSET ${spec.page * spec.pageSize}` : ""};`);
      if (seek) q.after(spec.after!);
      const offset = seek ? 0 : spec.page * spec.pageSize;
      // One extra row tells us whether there is a next page without counting.
      const sql = q.select(table.columns.map((c) => asShortText(c, this.flavor, CELL_LIMIT + 1)).join(", ") || "NULL", spec.sort, `\nLIMIT ${spec.pageSize + 1} OFFSET ${offset}`);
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
      return { columns: columnsOf(table), rows: page, hasMore: rows.length > spec.pageSize, durationMs, truncated, sql: display };
    });

  count: DatabaseAdapter["count"] = (table, spec) =>
    this.guard(async () => {
      const filtered = spec.filters.length > 0 || spec.search.trim() !== "";
      const estimate = filtered ? null : table.rowEstimate;
      if (!spec.exact && estimate !== null && estimate > 200_000) return { count: estimate, exact: false };
      const q = conditions(table, this.flavor, spec);
      try {
        const [[total]] = await this.executor.session({ timeoutMs: spec.exact ? 60_000 : 5_000, mode: "read" }, (s) => s.query(q.select("COUNT(*)", null), q.params));
        return { count: Number(total), exact: true };
      } catch (error) {
        // A slow count is not a failure: fall back to the estimate, or to "unknown".
        if (!spec.exact && error instanceof AppError && error.code === "timeout") return { count: estimate, exact: false };
        throw error;
      }
    });

  row: DatabaseAdapter["row"] = (table, key) =>
    this.guard(async () => {
      const names = Object.keys(key);
      if (!names.length) throw new AppError("invalid", "A key is required to load one row.");
      const q = conditions(table, this.flavor, { filters: names.map((column) => ({ column, op: "eq", value: key[column] })), search: "" });
      const rows = await this.executor.session({ timeoutMs: 10_000, mode: "read" }, (s) => s.query(q.select(table.columns.map((c) => asShortText(c, this.flavor, RESULT_CELL_LIMIT * 10)).join(", "), null, " LIMIT 1"), q.params));
      return { columns: columnsOf(table), row: rows[0] ?? null };
    });

  /** The server writes the statement itself, so tables get it too: it's exact down to partitions and character sets. */
  definition: DatabaseAdapter["definition"] = async (table) => {
    const view = isView(table.kind);
    try {
      const [[, sql]] = await this.executor.session({ timeoutMs: 8_000, mode: "read" }, (s) => s.query(`SHOW CREATE ${view ? "VIEW" : "TABLE"} ${qualified(table.schema, table.name, "mysql")}`));
      return view ? readableView(sql ?? "") : `${sql};`;
    } catch (error) {
      if (view && (error as { errno?: number }).errno === 1142) throw new AppError("forbidden", "Reading a view's definition needs the SHOW VIEW privilege, which this user doesn't have.");
      throw toQueryError(error);
    }
  };

  async *stream(...[table, spec, signal]: Parameters<DatabaseAdapter["stream"]>): ReturnType<DatabaseAdapter["stream"]> {
    const q = conditions(table, this.flavor, spec);
    const chosen = spec.columns?.length ? spec.columns.map((c) => q.column(c)) : table.columns;
    const columns = chosen.map((c) => ({ name: c.name, type: c.type, family: c.family }));
    const sql = q.select(chosen.map((c) => asText(c, this.flavor)).join(", "), spec.sort, `\nLIMIT ${EXPORT_ROW_CAP}`);

    // The session must stay open while the consumer pulls, so batches are handed over one at a time.
    type Batch = { rows: Cell[][]; done: boolean };
    let deliver!: (b: Batch) => void, reject!: (e: unknown) => void, resume: () => void = () => {};
    let next = new Promise<Batch>((res, rej) => { deliver = res; reject = rej; });
    let stopped = false;
    const running = this.executor
      .session({ timeoutMs: 10 * 60_000, mode: "read", signal }, async (s) => {
        let rows: Cell[][] = [];
        for await (const row of s.stream(sql, q.params)) {
          if (rows.push(row) < EXPORT_BATCH) continue;
          const wait = new Promise<void>((r) => { resume = r; });
          deliver({ rows, done: false });
          await wait;
          if (stopped) return;
          rows = [];
        }
        deliver({ rows, done: true });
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
    const kind = classify(spec.sql, "mysql");
    if (kind.verb === "use") {
      throw new AppError("query", "USE has no effect here, because every statement runs in a session of its own. Write database.table instead, or switch database in the top bar.");
    }
    if (spec.mode === "read" && !kind.readOnly) {
      throw new AppError("write_blocked", kind.verb && !["select", "with", "table", "values"].includes(kind.verb)
        ? `${kind.verb.toUpperCase()} isn't allowed in read-only mode.`
        : "Only statements that read are allowed in read-only mode. SELECT ... INTO and row locks aren't.");
    }
    try {
      return await this.executor.session({ timeoutMs: spec.timeoutMs, mode: spec.mode, signal, selectLimit: kind.cursorable ? spec.limit + 1 : undefined }, async (s) => {
        const started = performance.now();
        const result = await s.run(spec.sql, spec.limit + 1);
        const durationMs = performance.now() - started;
        return {
          columns: result.fields.map(describeField),
          rows: result.rows.slice(0, spec.limit).map((row) => row.map((cell, i) => toCell(result.fields[i], cell, RESULT_CELL_LIMIT))),
          limited: result.rows.length > spec.limit, durationMs,
          command: kind.cursorable ? "SELECT" : kind.verb.toUpperCase(),
          affected: !kind.readOnly && COUNTED.has(kind.verb) ? result.affected : null,
        };
      });
    } catch (error) {
      throw toQueryError(error, spec.sql);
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

const columnsOf = (table: TableMeta): ResultColumn[] => table.columns.map((c) => ({ name: c.name, type: c.type, family: c.family }));

const VIEW_PARTS = /'(?:[^'\\]|''|\\.)*'|`(?:[^`]|``)*`|[(),]|\bselect\b|(\s+)(?=(?:from|where|group by|having|order by|limit|union)\b)|(?<!\b(?:left|right|inner|cross))(\s+)(?=(?:left |right |inner |cross |straight_)?join\b)/gi;

/** MySQL stores a view on one long line with every name quoted. Gives each column, join and clause its own line. */
export function readableView(sql: string): string {
  const query = sql.replace(/^CREATE .*? VIEW .*? AS (?=\(?(?:select|with)\b)/i, "");
  let depth = 0, columns = false;
  return `${query.replace(VIEW_PARTS, (part, clause?: string, join?: string) => {
    if (join) return "\n  ";
    if (part === "(") depth++;
    else if (part === ")") depth--;
    else if (depth === 0) {
      if (part === ",") return columns ? ",\n  " : ", ";
      if (/^select$/i.test(part)) columns = true;
      if (clause) { columns = false; return "\n"; }
    }
    return part;
  })};`;
}

const factory = (flavor: Flavor) => async (secrets: ConnectionSecrets): Promise<DatabaseAdapter> => new MysqlAdapter(await createPoolExecutor(secrets, flavor), flavor);
export const createMysqlAdapter = factory(MYSQL);
export const createMariadbAdapter = factory(MARIADB);
