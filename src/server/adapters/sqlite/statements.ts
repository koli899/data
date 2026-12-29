import "server-only";
import type { Filter, Sort } from "@/shared/browse";
import type { ColumnMeta, TableMeta, TypeFamily } from "@/shared/metadata";
import { qualified, quoteIdent, quoteText } from "@/shared/sql";
import { AppError } from "../../http/errors";
import { converts, ISO_DATE } from "./values";

const ident = (name: string) => quoteIdent(name, "sqlite");
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const TIME = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/;
const isTimeOfDay = (column: ColumnMeta) => /^time\b/i.test(column.type);

/** 2025-02-30 has the right shape but isn't a day. */
const isDate = (value: string) => {
  if (!ISO_DATE.test(value)) return false;
  const day = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value.slice(0, 10);
};

/** A column cut to a length on the way out, for types that can hold megabytes. The process that reads it turns it into text. */
export function short(column: ColumnMeta, limit: number): string {
  const id = ident(column.name);
  if (column.family === "number" || column.family === "boolean" || column.family === "datetime") return id;
  return `CASE WHEN typeof(${id}) IN ('text', 'blob') THEN substr(${id}, 1, ${limit}) ELSE ${id} END`;
}

/** A value as it's shown, to search in. */
const asText = (column: ColumnMeta) => {
  const id = ident(column.name);
  return column.family === "binary" ? `CASE typeof(${id}) WHEN 'blob' THEN '0x' || lower(hex(${id})) ELSE ${id} END` : converts(column.type) && column.family !== "number" ? id : `CAST(${id} AS TEXT)`;
};

type Condition = { run: string; show: string; params: string[] };

/**
 * Builds browse SQL. Identifiers must exist in the introspected metadata and are
 * quoted; values are always bound parameters. Nothing from a request is inlined.
 * Each condition is written twice: once to run, once to read.
 */
export class SelectBuilder {
  private readonly where: Condition[] = [];

  constructor(readonly table: TableMeta) {}

  get params() {
    return this.where.flatMap((w) => w.params);
  }

  column(name: string): ColumnMeta {
    const column = this.table.columns.find((c) => c.name === name);
    if (!column) throw new AppError("invalid", `Column "${name}" doesn't exist in ${this.table.id}. Refresh the schema and try again.`);
    return column;
  }

  /** Any value can be compared with any other here, and text counts as larger than every number. So nonsense is refused instead of answered. */
  private value(column: ColumnMeta, raw: string): { left: string; run: string; show: string; param: string } {
    const value = raw.trim(), id = ident(column.name);
    const as = (left: string, wrap: (v: string) => string, param: string, show = quoteText(param, "sqlite")) => ({ left, run: wrap("?"), show: wrap(show), param });
    if (column.family === "boolean") {
      const flag = /^(true|t|yes|1)$/i.test(value) ? "1" : /^(false|f|no|0)$/i.test(value) ? "0" : value;
      return this.value({ ...column, family: "number" }, flag);
    }
    if (column.family === "number") {
      if (!NUMBER.test(value)) throw new AppError("query", `“${raw.slice(0, 60)}” isn't a number, so it can't be compared with ${column.name}.`);
      return as(id, (v) => v, value, value);
    }
    if (column.family === "datetime") {
      const clock = isTimeOfDay(column);
      if (!(clock ? TIME.test(value) : isDate(value))) {
        throw new AppError("query", `“${raw.slice(0, 60)}” isn't a ${clock ? "time" : "date"}, so it can't be compared with ${column.name}. Write it like ${clock ? "14:30" : "2025-01-31 or 2025-01-31 14:30"}.`);
      }
      if (column.epoch) return as(id, (v) => (column.epoch === "ms" ? `unixepoch(${v}, 'subsec') * 1000` : `unixepoch(${v})`), value);
      // One column can hold 2025-01-31T14:30Z next to 2025-01-31 14:30. As text they'd differ, as a moment they don't.
      return as(`julianday(${id})`, (v) => `julianday(${v})`, value);
    }
    if (column.family === "binary") {
      const hex = /^0x((?:[0-9a-f]{2})*)$/i.exec(value)?.[1];
      if (hex !== undefined) return { left: id, run: "unhex(?)", show: `x'${hex}'`, param: hex };
    }
    return as(converts(column.type) ? id : `CAST(${id} AS TEXT)`, (v) => v, raw);
  }

  private compare(column: ColumnMeta, symbol: string, raw: string): Condition {
    const v = this.value(column, raw);
    return { run: `${v.left} ${symbol} ${v.run}`, show: `${v.left} ${symbol} ${v.show}`, params: [v.param] };
  }

  /** LIKE ignores capitals, though only those of the English alphabet: that's all SQLite knows. */
  private like(column: ColumnMeta, value: string, start: boolean): Condition {
    const special = /[%_]/.test(value);
    const pattern = `${start ? "" : "%"}${special ? value.replace(/[%_|]/g, "|$&") : value}%`, tail = special ? " ESCAPE '|'" : "";
    return { run: `${asText(column)} LIKE ?${tail}`, show: `${asText(column)} LIKE ${quoteText(pattern, "sqlite")}${tail}`, params: [pattern] };
  }

  filter({ column: name, op, value }: Filter) {
    const column = this.column(name);
    const plain = (sql: string): Condition => ({ run: sql, show: sql, params: [] });
    switch (op) {
      case "null": this.where.push(plain(`${ident(name)} IS NULL`)); break;
      case "notnull": this.where.push(plain(`${ident(name)} IS NOT NULL`)); break;
      case "contains": this.where.push(this.like(column, value, false)); break;
      case "starts": this.where.push(this.like(column, value, true)); break;
      // IS NOT treats NULL as a value, so rows without one are kept: that's what "does not equal" means to a person.
      case "neq": this.where.push(this.compare(column, "IS NOT", value)); break;
      case "in": {
        const all = value.split(",").map((v) => v.trim()).filter(Boolean).slice(0, 100).map((v) => this.value(column, v));
        this.where.push(all.length ? { run: `${all[0].left} IN (${all.map((v) => v.run).join(", ")})`, show: `${all[0].left} IN (${all.map((v) => v.show).join(", ")})`, params: all.map((v) => v.param) } : plain("FALSE"));
        break;
      }
      default: this.where.push(this.compare(column, { eq: "=", gt: ">", gte: ">=", lt: "<", lte: "<=" }[op], value));
    }
  }

  search(term: string) {
    if (!term.trim()) return;
    const searchable: TypeFamily[] = ["text", "enum", "uuid", "number", "json", "other"];
    const parts = this.table.columns.filter((c) => searchable.includes(c.family)).map((c) => this.like(c, term.trim(), false));
    this.where.push(parts.length
      ? { run: `(${parts.map((p) => p.run).join(" OR ")})`, show: `(${parts.map((p) => p.show).join(" OR ")})`, params: parts.flatMap((p) => p.params) }
      : { run: "FALSE", show: "FALSE", params: [] });
  }

  /** The exact stored value of a key column, whatever its type is called. */
  private stored(name: string) {
    const column = this.column(name);
    if (column.family === "binary") return { left: ident(name), run: (hex: string) => (/^0x/i.test(hex) ? "unhex(substr(?, 3))" : "?") };
    return { left: converts(column.type) ? ident(name) : `CAST(${ident(name)} AS TEXT)`, run: () => "?" };
  }

  key(values: Record<string, string>) {
    for (const [name, value] of Object.entries(values)) {
      const { left, run } = this.stored(name);
      this.where.push({ run: `${left} = ${run(value)}`, show: `${left} = ${quoteText(value, "sqlite")}`, params: [value] });
    }
  }

  /** Whether the next page can start after a key. It can't when the key's text doesn't say how SQLite sorts it. */
  get seekable() {
    return this.table.primaryKey.length > 0 && this.table.primaryKey.every((name) => { const c = this.column(name); return c.family !== "binary" && converts(c.type); });
  }

  /** Seek past the last primary key instead of counting through OFFSET rows. */
  after(key: string[]) {
    const pk = this.table.primaryKey;
    if (key.length !== pk.length) throw new AppError("invalid", "The page cursor doesn't match this table.");
    const names = pk.map(ident).join(", "), row = (parts: string[]) => (parts.length > 1 ? `(${parts.join(", ")})` : parts[0]);
    this.where.push({ run: `${pk.length > 1 ? `(${names})` : names} > ${row(pk.map(() => "?"))}`, show: "", params: key });
  }

  private from(side: "run" | "show") {
    return `FROM ${qualified(this.table.schema, this.table.name, "sqlite")}${side === "run" ? " AS t" : ""}${this.where.length ? `\nWHERE ${this.where.map((w) => w[side]).join("\n  AND ")}` : ""}`;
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
