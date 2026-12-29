import type { EngineId } from "./metadata";

/** What people call things in the database they're looking at. */
export type Terms = {
  table: string; tables: string; row: string; rows: string; column: string; columns: string;
  /** A field that points at another table. */
  link: string; links: string;
  /** The language, as a name for the page where it's written. */
  query: string;
  schema: string;
  /** Stands in for a value that isn't there. */
  nothing: string;
};
const SQL: Terms = { table: "table", tables: "tables", row: "row", rows: "rows", column: "column", columns: "columns", link: "foreign key", links: "foreign keys", query: "SQL", schema: "schema", nothing: "NULL" };
const MONGO: Terms = { table: "collection", tables: "collections", row: "document", rows: "documents", column: "field", columns: "fields", link: "reference", links: "references", query: "query", schema: "database", nothing: "–" };

export const termsFor = (engine: EngineId | undefined): Terms => (engine === "mongodb" ? MONGO : SQL);
export const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
