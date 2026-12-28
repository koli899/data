import "server-only";
import type { BrowseResult, BrowseSpec, Cell, CountResult, CountSpec, ExportSpec, ResultColumn } from "@/shared/browse";
import type { ConnectionReport, SslMode } from "@/shared/connection";
import type { DatabaseSnapshot, EngineId, TableMeta } from "@/shared/metadata";
import type { QueryResult, QuerySpec } from "@/shared/query";

/** Resolved credentials. Lives only in server memory, never in a response or log. */
export type ConnectionSecrets = {
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  sslMode: SslMode;
  sslCa: string | null;
};

/**
 * What one engine must provide. Services call this and nothing engine-specific,
 * so a new engine is one folder plus one line in the registry.
 */
export interface DatabaseAdapter {
  readonly engine: EngineId;
  probe(): Promise<ConnectionReport>;
  introspect(): Promise<DatabaseSnapshot>;
  browse(table: TableMeta, spec: BrowseSpec): Promise<BrowseResult>;
  count(table: TableMeta, spec: CountSpec): Promise<CountResult>;
  /** One full row by primary key, without cell truncation. */
  row(table: TableMeta, key: Record<string, string>): Promise<{ columns: ResultColumn[]; row: Cell[] | null }>;
  /** The SQL behind a view or table, or null when the engine can't tell. Tables are then rebuilt from metadata. */
  definition(table: TableMeta): Promise<string | null>;
  stream(table: TableMeta, spec: ExportSpec, signal: AbortSignal): AsyncGenerator<{ columns: ResultColumn[]; rows: Cell[][] }>;
  execute(spec: QuerySpec, signal: AbortSignal): Promise<QueryResult>;
  close(): Promise<void>;
}

export type AdapterFactory = (secrets: ConnectionSecrets) => Promise<DatabaseAdapter>;
