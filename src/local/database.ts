import { browseRequest, countRequest, exportRequest, rowRequest } from "@/shared/browse";
import { tableId, type DatabaseSnapshot, type EngineId, type TableMeta } from "@/shared/metadata";
import { queryRequest } from "@/shared/query";
import { changesSchema } from "@/shared/sql";
import { exportName, exportText } from "@/server/adapters/export";
import type { DatabaseAdapter } from "@/server/adapters/types";
import { AppError } from "@/server/http/errors";
import { checkStatement, Runs, shiftPosition } from "@/server/statement";

/**
 * One database that is open outside of the app's server. It answers the same requests as the routes
 * under /api/connections/[id], with the same adapters and the same checks, so the pages can't tell
 * the difference. It runs in the helper and in the worker that holds a dropped backup.
 */
export class LocalDatabase {
  private adapter: Promise<DatabaseAdapter> | null = null;
  private snapshot: Promise<DatabaseSnapshot> | null = null;
  private readonly runs = new Runs();

  constructor(readonly engine: EngineId, private readonly writable: boolean, private readonly open: () => Promise<DatabaseAdapter>) {}

  private connect(): Promise<DatabaseAdapter> {
    if (!this.adapter) {
      const adapter = (this.adapter = this.open());
      // Don't remember a failure.
      adapter.catch(() => { if (this.adapter === adapter) this.adapter = null; });
    }
    return this.adapter;
  }

  async close() {
    const { adapter } = this;
    this.adapter = null;
    this.snapshot = null;
    await adapter?.then((a) => a.close()).catch(() => {});
  }

  async probe(fresh = false) {
    if (fresh) await this.close();
    const report = await (await this.connect()).probe();
    if (report.state !== "connected") await this.close();
    return report;
  }

  structure(refresh = false): Promise<DatabaseSnapshot> {
    if (!this.snapshot || refresh) {
      const snapshot = (this.snapshot = this.connect().then((a) => a.introspect()));
      snapshot.catch(() => { if (this.snapshot === snapshot) this.snapshot = null; });
    }
    return this.snapshot;
  }

  /** Requests name a table; only tables found by introspection are ever queried. */
  private async table(schema: string, name: string): Promise<TableMeta> {
    const id = tableId(schema, name);
    const find = (s: DatabaseSnapshot) => s.tables.find((t) => t.id === id);
    const table = find(await this.structure()) ?? find(await this.structure(true));
    if (!table) throw new AppError("not_found", `${id} doesn't exist in this database.`);
    return table;
  }

  async handle(method: string, action: string, input: unknown, signal: AbortSignal): Promise<unknown> {
    switch (`${method} ${action}`) {
      case "GET health": return this.probe();
      case "POST health": return this.probe(true);
      case "GET snapshot": return this.structure();
      case "POST snapshot": return this.structure(true);
      case "POST browse": {
        const spec = browseRequest.parse(input), table = await this.table(spec.schema, spec.table);
        return (await this.connect()).browse(table, spec);
      }
      case "POST count": {
        const spec = countRequest.parse(input), table = await this.table(spec.schema, spec.table);
        return (await this.connect()).count(table, spec);
      }
      case "POST row": {
        const spec = rowRequest.parse(input), table = await this.table(spec.schema, spec.table);
        return (await this.connect()).row(table, spec.key);
      }
      case "GET definition": {
        const { schema = "", table: name = "" } = input as { schema?: string; table?: string };
        const table = await this.table(schema, name);
        return { sql: await (await this.connect()).definition(table) };
      }
      case "POST query": return this.query(input, signal);
      case "POST query/cancel": return this.runs.cancel(String((input as { runId?: unknown } | null)?.runId));
      default: throw new AppError("not_found", "There is nothing at this address.");
    }
  }

  private async query(input: unknown, signal: AbortSignal) {
    const spec = queryRequest.parse(input);
    const { text, start, kind, dialect } = checkStatement(spec, this.engine, this.writable);
    const cancelled = this.runs.begin(spec.runId);
    try {
      const result = await (await this.connect()).execute({ ...spec, sql: text }, AbortSignal.any([cancelled, signal]));
      if (spec.mode === "write" && changesSchema(kind.verb, dialect)) this.snapshot = null;
      return result;
    } catch (error) {
      throw shiftPosition(error, start);
    } finally {
      this.runs.end(spec.runId);
    }
  }

  async export(input: unknown, signal: AbortSignal): Promise<{ name: string; pieces: AsyncGenerator<string> }> {
    const spec = exportRequest.parse(input), table = await this.table(spec.schema, spec.table);
    return { name: exportName(table, spec.format), pieces: exportText((await this.connect()).stream(table, spec, signal), spec.format) };
  }
}
