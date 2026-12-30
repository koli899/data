import "server-only";
import type { Filter, Sort } from "@/shared/browse";
import type { ColumnMeta, TableMeta, TypeFamily } from "@/shared/metadata";
import { qualified, quoteIdent, quoteText } from "@/shared/sql";
import { AppError } from "../../http/errors";
import type { Flavor } from "./flavor";
import { isFlag } from "./values";

const ident = (name: string) => quoteIdent(name, "mysql");
const NUMBER = /^[+-]?(?:\d+(?:\.(\d*))?|\.(\d+))(e[+-]?\d+)?$/i;
const DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:[+-]\d{2}:\d{2})?)?$/;
const TIME = /^-?\d{1,3}:[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?$/;
const isDate = (value: string) => {
  const m = DATE.exec(value);
  if (!m) return false;
  const day = new Date(Date.UTC(2000, 0));
  day.setUTCFullYear(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return day.getUTCMonth() === Number(m[2]) - 1 && day.getUTCDate() === Number(m[3]);
};
const base = (type: string) => /^[a-z]+/i.exec(type)?.[0].toLowerCase() ?? "";

const GEOMETRY = /^(geometry|geom(etry)?collection|(multi)?(point|linestring|polygon))$/;

/** An expression that prints a column exactly as the app shows it. */
export function asText(column: ColumnMeta, flavor: Flavor): string {
  const id = ident(column.name), type = base(column.type);
  if (isFlag(column.type)) return `CASE ${id} WHEN 1 THEN 'true' WHEN 0 THEN 'false' ELSE CAST(${id} + 0 AS CHAR) END`;
  if (type === "bit") return `CAST(${id} + 0 AS CHAR)`;
  if (column.family === "binary") return `LOWER(CONCAT('0x', HEX(${id})))`;
  if (type === "vector") return `${flavor.vectorText}(${id})`;
  if (GEOMETRY.test(type)) return `ST_AsText(${id})`;
  return column.family === "text" ? id : `CAST(${id} AS CHAR)`;
}

/** The same, cut on the server, for types that can hold megabytes. */
export function asShortText(column: ColumnMeta, flavor: Flavor, limit: number): string {
  // Two hex digits per byte. Cutting the bytes first saves the server from printing a whole file.
  if (column.family === "binary") return `LOWER(CONCAT('0x', HEX(LEFT(${ident(column.name)}, ${Math.ceil(limit / 2)}))))`;
  return ["text", "json", "array", "other"].includes(column.family) ? `LEFT(${asText(column, flavor)}, ${limit})` : asText(column, flavor);
}

/**
 * Builds browse SQL. Identifiers must exist in the introspected metadata and are
 * quoted; values are always bound parameters. Nothing from a request is inlined.
 * Each condition is written twice: once to run, once to read.
 */
export class SelectBuilder {
  private readonly where: { run: string; show: string; params: string[] }[] = [];

  constructor(readonly table: TableMeta, private readonly flavor: Flavor) {}

  get params() {
    return this.where.flatMap((w) => w.params);
  }

  column(name: string): ColumnMeta {
    const column = this.table.columns.find((c) => c.name === name);
    if (!column) throw new AppError("invalid", `Column "${name}" doesn't exist in ${this.table.id}. Refresh the schema and try again.`);
    return column;
  }

  /**
   * MySQL compares text with a number by rounding both to floating point, reads "abc"
   * as 0 and an impossible date as year 0. So values are checked here, and numbers
   * are bound with an exact type.
   */
  private value(column: ColumnMeta, raw: string): { run: string; show: string; param: string } {
    const value = raw.trim(), type = base(column.type);
    if (column.family === "boolean") {
      const flag = /^(true|t|yes|1)$/i.test(value) ? "1" : /^(false|f|no|0)$/i.test(value) ? "0" : value;
      return this.value({ ...column, family: "number", type: "int" }, flag);
    }
    if (column.family === "number") {
      const m = NUMBER.exec(value);
      if (!m) throw new AppError("query", `“${raw.slice(0, 60)}” isn't a number, so it can't be compared with ${column.name}.`);
      const scale = Math.min(30, (m[1] ?? m[2] ?? "").length);
      // A FLOAT holds 0.1 as 0.10000000149…, so that's the number to look for. Rounding it here works on every version.
      const exact = type === "float" ? String(Math.fround(Number(value))) : value;
      return { run: type === "float" || type === "double" || m[3] ? "(? + 0e0)" : `CAST(? AS DECIMAL(65, ${scale}))`, show: exact, param: exact };
    }
    if (column.family === "datetime" && !(type === "time" ? TIME.test(value) : isDate(value))) {
      throw new AppError("query", `“${raw.slice(0, 60)}” isn't a ${type === "time" ? "time" : "date"}, so it can't be compared with ${column.name}. Write it like ${type === "time" ? "14:30" : type === "date" ? "2025-01-31" : "2025-01-31 14:30"}.`);
    }
    if (column.family === "binary") {
      const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) && column.type === "binary(16)";
      const hex = uuid ? value.replaceAll("-", "") : /^0x((?:[0-9a-f]{2})*)$/i.exec(value)?.[1];
      if (hex !== undefined) return { run: "UNHEX(?)", show: `0x${hex}`, param: hex };
    }
    return { run: "?", show: quoteText(raw, "mysql"), param: raw };
  }

  private compare(column: ColumnMeta, symbol: string, raw: string) {
    // A JSON value or a shape never equals a string, but its text does.
    const left = column.family === "json" || GEOMETRY.test(base(column.type)) ? asText(column, this.flavor) : ident(column.name);
    const v = this.value(column, raw);
    return { run: `${left} ${symbol} ${v.run}`, show: `${left} ${symbol} ${v.show}`, params: [v.param] };
  }

  /** Matches in any capitalisation, whatever the column's own collation says. */
  private like(column: ColumnMeta, value: string, start: boolean) {
    // A bar escapes the wildcards: a backslash would depend on the server's settings.
    const special = /[%_\\]/.test(value);
    const text = special ? value.replace(/[%_|]/g, "|$&") : value;
    const pattern = `${start ? "" : "%"}${text.toLowerCase()}%`;
    const left = column.family === "number" ? asText(column, this.flavor) : `LOWER(${asText(column, this.flavor)})`, tail = special ? " ESCAPE '|'" : "";
    return { run: `${left} LIKE ?${tail}`, show: `${left} LIKE ${quoteText(pattern, "mysql")}${tail}`, params: [pattern] };
  }

  filter({ column: name, op, value }: Filter) {
    const column = this.column(name);
    const plain = (sql: string) => ({ run: sql, show: sql, params: [] });
    switch (op) {
      case "null": this.where.push(plain(`${ident(name)} IS NULL`)); break;
      case "notnull": this.where.push(plain(`${ident(name)} IS NOT NULL`)); break;
      case "contains": this.where.push(this.like(column, value, false)); break;
      case "starts": this.where.push(this.like(column, value, true)); break;
      // <=> treats NULL as a value, so rows without one are kept: that's what "does not equal" means to a person.
      case "neq": {
        const same = this.compare(column, "<=>", value);
        this.where.push({ ...same, run: `NOT (${same.run})`, show: `NOT (${same.show})` });
        break;
      }
      case "in": {
        const all = value.split(",").map((v) => v.trim()).filter(Boolean).slice(0, 100).map((v) => this.value(column, v));
        const left = column.family === "json" ? asText(column, this.flavor) : ident(name);
        this.where.push(all.length ? { run: `${left} IN (${all.map((v) => v.run).join(", ")})`, show: `${left} IN (${all.map((v) => v.show).join(", ")})`, params: all.map((v) => v.param) } : plain("FALSE"));
        break;
      }
      default: this.where.push(this.compare(column, { eq: "=", gt: ">", gte: ">=", lt: "<", lte: "<=" }[op], value));
    }
  }

  search(term: string) {
    if (!term.trim()) return;
    const searchable: TypeFamily[] = ["text", "enum", "uuid", "array", "number", "json"];
    const parts = this.table.columns.filter((c) => searchable.includes(c.family)).map((c) => this.like(c, term.trim(), false));
    this.where.push(parts.length
      ? { run: `(${parts.map((p) => p.run).join(" OR ")})`, show: `(${parts.map((p) => p.show).join(" OR ")})`, params: parts.flatMap((p) => p.params) }
      : { run: "FALSE", show: "FALSE", params: [] });
  }

  /**
   * Seek past the last primary key instead of counting through OFFSET rows.
   * MySQL can't use the index for (a, b) > (x, y), so the comparison is spelled out.
   */
  after(key: string[]) {
    const pk = this.table.primaryKey;
    if (!pk.length || key.length !== pk.length) throw new AppError("invalid", "The page cursor doesn't match this table.");
    const steps = pk.map((_, i) => [...pk.slice(0, i).map((name, j) => this.compare(this.column(name), "=", key[j])), this.compare(this.column(pk[i]), ">", key[i])]);
    const join = (side: "run" | "show") => `(${steps.map((s) => (s.length > 1 ? `(${s.map((c) => c[side]).join(" AND ")})` : s[0][side])).join(" OR ")})`;
    this.where.push({ run: join("run"), show: join("show"), params: steps.flat().flatMap((c) => c.params) });
  }

  private from(side: "run" | "show") {
    return `FROM ${qualified(this.table.schema, this.table.name, "mysql")}${side === "run" ? " AS t" : ""}${this.where.length ? `\nWHERE ${this.where.map((w) => w[side]).join("\n  AND ")}` : ""}`;
  }

  /** User sort first, then the primary key so pages never overlap. */
  private orderBy(sort: Sort[], prefix: string) {
    const parts = sort.map((s) => `${prefix}${ident(this.column(s.column).name)}${s.desc ? " DESC" : ""}`);
    for (const key of this.table.primaryKey) if (!sort.some((s) => s.column === key)) parts.push(`${prefix}${ident(key)}`);
    return parts.length ? `\nORDER BY ${parts.join(", ")}` : "";
  }

  /** The statement to run, with `?` for every value. Sort columns are qualified so they never mean an output column. */
  select(expressions: string, sort: Sort[] | null, tail = "") {
    return `SELECT ${expressions}\n${this.from("run")}${sort ? this.orderBy(sort, "t.") : ""}${tail}`;
  }

  /** Readable version for the "copy as SQL" button, with values shown as literals. */
  display(sort: Sort[], tail: string) {
    return `SELECT *\n${this.from("show")}${this.orderBy(sort, "")}${tail}`;
  }
}
