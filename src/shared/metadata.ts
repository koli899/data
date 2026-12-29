/**
 * Engine-neutral description of a database. Adapters produce it, everything else
 * (explorer, diagrams, autocomplete, command palette) reads it.
 */
export type TableKind = "table" | "partitioned" | "view" | "matview" | "foreign" | "virtual";

export type TypeFamily = "text" | "number" | "boolean" | "datetime" | "json" | "uuid" | "enum" | "array" | "binary" | "other";

export type ColumnMeta = {
  name: string;
  position: number;
  type: string;
  family: TypeFamily;
  nullable: boolean;
  default: string | null;
  generated: "stored" | "virtual" | null;
  identity: boolean;
  enumValues: string[] | null;
  comment: string | null;
  /** SQLite keeps many dates as a count of seconds or milliseconds since 1970. */
  epoch?: "s" | "ms";
};

export type IndexMeta = {
  name: string;
  method: string;
  /** Column names or expressions, in index order. */
  columns: string[];
  unique: boolean;
  primary: boolean;
  valid: boolean;
  predicate: string | null;
  definition: string;
  sizeBytes: number | null;
  scans: number | null;
};

export type ConstraintMeta = {
  name: string;
  type: "primary" | "unique" | "check" | "exclude" | "foreign";
  columns: string[];
  definition: string;
};

export type TableMeta = {
  id: string;
  schema: string;
  name: string;
  kind: TableKind;
  comment: string | null;
  /** Planner estimate. null means the engine has no statistics yet. */
  rowEstimate: number | null;
  sizeBytes: number | null;
  indexBytes: number | null;
  partitions: number;
  columns: ColumnMeta[];
  primaryKey: string[];
  indexes: IndexMeta[];
  constraints: ConstraintMeta[];
  /** Pure N:M link table: its primary key is exactly two foreign keys. */
  junction: boolean;
};

export type ReferentialAction = "NO ACTION" | "RESTRICT" | "CASCADE" | "SET NULL" | "SET DEFAULT";

export type RelationMeta = {
  id: string;
  name: string;
  source: string;
  sourceColumns: string[];
  target: string;
  targetColumns: string[];
  /** Read from target to source: one-to-one or one-to-many. */
  cardinality: "one-to-one" | "one-to-many";
  /** True when the referencing side may be NULL. */
  optional: boolean;
  onUpdate: ReferentialAction;
  onDelete: ReferentialAction;
  /** True when an index covers the referencing columns. */
  indexed: boolean;
};

export type DependencyMeta = { source: string; target: string };

export type SchemaMeta = { name: string; comment: string | null };

export type DatabaseSnapshot = {
  engine: EngineId;
  version: string;
  database: string;
  user: string;
  sizeBytes: number | null;
  isReplica: boolean;
  capturedAt: string;
  schemas: SchemaMeta[];
  tables: TableMeta[];
  relations: RelationMeta[];
  /** View -> relation it reads from. */
  dependencies: DependencyMeta[];
  siblings: { name: string; sizeBytes: number | null; current: boolean }[];
};

export type EngineId = "postgres" | "mysql" | "mariadb" | "sqlite" | "mssql" | "mongodb";

export const tableId = (schema: string, name: string) =>
  `${schema.replaceAll(".", "\\.")}.${name.replaceAll(".", "\\.")}`;

export const isView = (kind: TableKind) => kind === "view" || kind === "matview";
