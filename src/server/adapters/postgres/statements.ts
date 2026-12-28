import "server-only";
import type { Filter, Sort } from "@/shared/browse";
import type { ColumnMeta, TableMeta, TypeFamily } from "@/shared/metadata";
import { qualified, quoteIdent } from "@/shared/sql";
import { AppError } from "../../http/errors";

/**
 * Builds browse SQL. Identifiers must exist in the introspected metadata and are
 * quoted; values are always bound parameters. Nothing from a request is inlined.
 */
export class SelectBuilder {
  readonly params: string[] = [];
  private readonly where: string[] = [];

  constructor(readonly table: TableMeta) {}

  column(name: string): ColumnMeta {
    const column = this.table.columns.find((c) => c.name === name);
    if (!column) throw new AppError("invalid", `Column "${name}" doesn't exist in ${this.table.id}. Refresh the schema and try again.`);
    return column;
  }

  bind(value: string) {
    this.params.push(value);
    return `$${this.params.length}`;
  }

  filter({ column: name, op, value }: Filter) {
    const column = this.column(name);
    const id = quoteIdent(name);
    // json has no equality operator, and arrays compare more predictably as text.
    const left = column.type === "json" ? `${id}::text` : id;
    const like = (pattern: string) => `${id}::text ILIKE ${this.bind(pattern)}`;
    const escaped = value.replace(/[\\%_]/g, "\\$&");
    switch (op) {
      case "null": this.where.push(`${id} IS NULL`); break;
      case "notnull": this.where.push(`${id} IS NOT NULL`); break;
      case "contains": this.where.push(like(`%${escaped}%`)); break;
      case "starts": this.where.push(like(`${escaped}%`)); break;
      // IS DISTINCT FROM keeps NULL rows, which is what "does not equal" means to a person.
      case "neq": this.where.push(`${left} IS DISTINCT FROM ${this.bind(value)}`); break;
      case "in": {
        const values = value.split(",").map((v) => v.trim()).filter(Boolean).slice(0, 100);
        this.where.push(values.length ? `${left} IN (${values.map((v) => this.bind(v)).join(", ")})` : "false");
        break;
      }
      default: {
        const symbol = { eq: "=", gt: ">", gte: ">=", lt: "<", lte: "<=" }[op];
        this.where.push(`${left} ${symbol} ${this.bind(value)}`);
      }
    }
  }

  search(term: string) {
    if (!term.trim()) return;
    const searchable: TypeFamily[] = ["text", "enum", "uuid", "number", "json"];
    const columns = this.table.columns.filter((c) => searchable.includes(c.family));
    if (!columns.length) { this.where.push("false"); return; }
    const p = this.bind(`%${term.trim().replace(/[\\%_]/g, "\\$&")}%`);
    this.where.push(`(${columns.map((c) => `${quoteIdent(c.name)}::text ILIKE ${p}`).join(" OR ")})`);
  }

  /** Seek past the last primary key instead of counting through OFFSET rows. */
  after(key: string[]) {
    const pk = this.table.primaryKey;
    if (!pk.length || key.length !== pk.length) throw new AppError("invalid", "The page cursor doesn't match this table.");
    this.where.push(`(${pk.map((k) => quoteIdent(k)).join(", ")}) > (${key.map((v) => this.bind(v)).join(", ")})`);
  }

  get from() {
    return `FROM ${qualified(this.table.schema, this.table.name)} AS t${this.where.length ? `\nWHERE ${this.where.join("\n  AND ")}` : ""}`;
  }

  /**
   * User sort first, then the primary key so pages never overlap. Columns are
   * qualified because we select them as text: a bare name in ORDER BY would pick
   * the text output column and sort 9 after 10.
   */
  orderBy(sort: Sort[]) {
    const parts = sort.map((s) => `t.${quoteIdent(this.column(s.column).name)} ${s.desc ? "DESC NULLS LAST" : "ASC"}`);
    for (const key of this.table.primaryKey) if (!sort.some((s) => s.column === key)) parts.push(`t.${quoteIdent(key)}`);
    return parts.length ? `\nORDER BY ${parts.join(", ")}` : "";
  }

  /** Readable version for the "copy as SQL" button, with values shown as literals. */
  display(tail: string) {
    // `SELECT *` has no renamed outputs, so the alias isn't needed to read or run it.
    const body = `SELECT *\n${this.from.replace(" AS t", "")}${tail.replace(/\bt\.(?=["a-z_])/g, "")}`;
    return body.replace(/\$(\d+)/g, (_, n) => `'${this.params[Number(n) - 1].replaceAll("'", "''")}'`);
  }
}

/** These types can hold megabytes per value, so the database trims them before sending. */
export const isUnbounded = (family: TypeFamily) => ["text", "json", "array", "binary", "other"].includes(family);
