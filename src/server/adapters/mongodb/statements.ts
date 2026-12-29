import "server-only";
import { Binary, BSON, BSONRegExp, Decimal128, Long, ObjectId, UUID } from "mongodb";
import type { Filter, Sort } from "@/shared/browse";
import type { ColumnMeta, TableMeta } from "@/shared/metadata";
import { shellCall, shellCollection } from "@/shared/mongo/print";
import { AppError } from "../../http/errors";
import { HEX_ID, readDate, UUID_TEXT, type Doc } from "./values";

const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const NUMERIC = ["int", "long", "double", "decimal"];
/** Text fields that one search looks through. Each is a pattern of its own to match. */
const SEARCHED = 40;

/** The types seen in a field. Empty when nothing is known about it. */
const typesOf = (column: ColumnMeta) => [...new Set(column.type.split(" | ").map((t) => t.replace(/\[\]$/, "")))].filter((t) => t && t !== "null" && t !== "array");

type Meaning = { group: "number" | "date" | "id" | "uuid" | "text" | "flag" | "object" | "bytes"; value: unknown };

/**
 * What a typed value can stand for. MongoDB never treats 5 and "5" as the same, so text from a filter box
 * has to become the type that is stored. With no types known, everything it could be is tried.
 */
export function meanings(raw: string, types: string[]): Meaning[] {
  const text = raw.trim(), any = types.length === 0 || types.includes("…"), has = (...wanted: string[]) => any || wanted.some((t) => types.includes(t));
  const out: Meaning[] = [];
  if (has("string", "symbol")) out.push({ group: "text", value: raw });
  if (has(...NUMERIC) && NUMBER.test(text)) {
    // 0.1 as a decimal is exactly that, and as a double it isn't. So each is asked for in its own type.
    if (has("int", "long", "double")) {
      const n = Number(text), big = /^[+-]?\d+$/.test(text) && !Number.isSafeInteger(n) ? BigInt(text) : null;
      out.push({ group: "number", value: big !== null && big >= BigInt("-9223372036854775808") && big <= BigInt("9223372036854775807") ? Long.fromBigInt(big) : n });
    }
    if (has("decimal") && (!any || /[.e]/i.test(text) || text.length > 15)) out.push({ group: "number", value: Decimal128.fromStringWithRounding(text) });
  }
  if (has("date")) { const date = readDate(text); if (date) out.push({ group: "date", value: date }); }
  if (has("objectId") && HEX_ID.test(text)) out.push({ group: "id", value: new ObjectId(text) });
  if (has("uuid") && UUID_TEXT.test(text)) out.push({ group: "uuid", value: new UUID(text) });
  if (has("bool") && /^(true|false)$/i.test(text)) out.push({ group: "flag", value: text.toLowerCase() === "true" });
  else if (types.length === 1 && types[0] === "bool" && /^(yes|no|1|0)$/i.test(text)) out.push({ group: "flag", value: /^(yes|1)$/i.test(text) });
  if (has("binData") && /^0x(?:[\da-f]{2})*$/i.test(text)) out.push({ group: "bytes", value: new Binary(Buffer.from(text.slice(2), "hex")) });
  if (has("object", "dbRef") && /^\{[\s\S]*\}$/.test(text)) { try { out.push({ group: "object", value: BSON.EJSON.parse(text, { relaxed: true }) }); } catch { /* Not JSON, so it isn't an object. */ } }
  return out;
}

const EXPECTED: [string[], string][] = [
  [NUMERIC, "a number"], [["date"], "a date. Write it like 2026-01-31 or 2026-01-31 14:30"], [["objectId"], "an id. Those have 24 characters, from 0 to 9 and a to f"],
  [["uuid"], "a UUID"], [["bool"], "true or false"], [["object", "dbRef"], "an object. Write it as JSON"], [["binData"], "binary data. Write it like 0x1f2e"],
];

const simple = (value: unknown): value is Doc => Boolean(value) && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
const isOperators = (value: unknown): value is Doc => simple(value) && Object.keys(value).length > 0 && Object.keys(value).every((k) => k.startsWith("$"));

/** Conditions in one object where that says the same, because that's how people write them. */
export function all(parts: Doc[]): Doc {
  const out: Doc = {};
  for (const part of parts) {
    for (const [key, value] of Object.entries(part)) {
      const have = out[key];
      if (!Object.hasOwn(out, key)) out[key] = value;
      else if (isOperators(have) && isOperators(value) && Object.keys(value).every((k) => !(k in have))) out[key] = { ...have, ...value };
      else return { $and: parts };
    }
  }
  return out;
}

/** A pattern ends at a zero byte, so one in the text has to be spelled out. */
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("\0", "\\x00");

/**
 * Builds the filter and order for browsing. A value from a request is only ever a value here, and a name
 * that begins with $ is refused, so nothing in a request can become an operator.
 */
export class FindBuilder {
  private readonly parts: Doc[] = [];

  constructor(readonly table: TableMeta) {}

  /** Documents may have fields that no sampled one had. Those can be used too, only without knowing their type. */
  column(name: string): ColumnMeta {
    const known = this.table.columns.find((c) => c.name === name);
    if (known) return known;
    if (!name || name.includes("\0") || name.split(".").some((part) => !part || part.startsWith("$"))) throw new AppError("invalid", `“${name.slice(0, 60)}” can't be the name of a field.`);
    return { name, position: 0, type: "", family: "other", nullable: true, default: null, generated: null, identity: false, enumValues: null, comment: null };
  }

  private read(column: ColumnMeta, raw: string): Meaning[] {
    const types = typesOf(column), found = meanings(raw, types);
    if (found.length) return found;
    const expected = EXPECTED.filter(([group]) => group.some((t) => types.includes(t))).map(([, says]) => says);
    throw new AppError("query", expected.length ? `“${raw.slice(0, 60)}” can't be compared with ${column.name}, which is ${expected[0]}.` : `Values of ${column.name} can't be compared with text.`);
  }

  /** Text is matched as it is. Other values are turned into text first, which MongoDB can't do inside a list. */
  private like(column: ColumnMeta, text: string, start: boolean): Doc {
    const types = typesOf(column), pattern = `${start ? "^" : ""}${escape(text)}`;
    const direct: Doc = { [column.name]: new BSONRegExp(pattern, "i") };
    if (!types.length || types.some((t) => t === "string" || t === "symbol")) return direct;
    if (column.lists?.length || types.every((t) => ["uuid", "binData", "object", "dbRef"].includes(t))) throw new AppError("query", `“${start ? "Starts with" : "Contains"}” only works on text, and ${column.name} holds ${types.join(" or ")}. Use “equals” instead.`);
    return { $expr: { $regexMatch: { input: { $convert: { input: `$${column.name}`, to: "string", onError: "", onNull: "" } }, regex: pattern, options: "i" } } };
  }

  filter({ column: name, op, value }: Filter) {
    const column = this.column(name);
    const several = (found: Meaning[]) => found.map((m) => m.value);
    switch (op) {
      // A field that is missing and one that holds null both have no value.
      case "null": this.parts.push({ [name]: null }); break;
      case "notnull": this.parts.push({ [name]: { $ne: null } }); break;
      case "contains": this.parts.push(this.like(column, value, false)); break;
      case "starts": this.parts.push(this.like(column, value, true)); break;
      case "eq": { const v = several(this.read(column, value)); this.parts.push({ [name]: v.length > 1 ? { $in: v } : simple(v[0]) ? { $eq: v[0] } : v[0] }); break; }
      case "neq": { const v = several(this.read(column, value)); this.parts.push({ [name]: v.length > 1 ? { $nin: v } : { $ne: v[0] } }); break; }
      case "in": this.parts.push({ [name]: { $in: value.split(",").map((v) => v.trim()).filter(Boolean).slice(0, 100).flatMap((v) => several(this.read(column, v))) } }); break;
      default: {
        // MongoDB compares within a type, so a field with several types needs a condition for each.
        const found = this.read(column, value), first = found.filter((m, i) => found.findIndex((o) => o.group === m.group) === i);
        const options = first.map((m) => ({ [name]: { [`$${op}`]: m.value } }));
        this.parts.push(options.length > 1 ? { $or: options } : options[0]);
      }
    }
  }

  search(term: string) {
    const text = term.trim();
    if (!text) return;
    const pattern = new BSONRegExp(escape(text), "i"), options: Doc[] = [];
    for (const column of this.table.columns) {
      const types = typesOf(column);
      if (types.includes("string") && options.length < SEARCHED) options.push({ [column.name]: pattern });
      const exact = meanings(text, types.filter((t) => t !== "string" && t !== "object"));
      if (types.some((t) => ["objectId", "uuid", ...NUMERIC].includes(t))) for (const m of exact) if (["id", "uuid", "number"].includes(m.group)) options.push({ [column.name]: m.value });
    }
    this.parts.push(options.length > 1 ? { $or: options } : (options[0] ?? { _id: { $in: [] } }));
  }

  add(part: Doc) {
    this.parts.push(part);
  }

  get filters() {
    return all(this.parts);
  }

  /** The chosen order, and then _id so pages never overlap. */
  order(sort: Sort[]): Doc {
    const order: Doc = {};
    for (const s of sort) order[this.column(s.column).name] ??= s.desc ? -1 : 1;
    if (this.table.primaryKey.length) order._id ??= 1;
    return order;
  }

  /** What was asked, as it would be typed in the shell. */
  display(sort: Sort[], skip: number, limit: number): string {
    const order = this.order(sort);
    return `${shellCall(shellCollection(this.table.name), [
      ["find", this.filters], ...(Object.keys(order).length ? [["sort", order] as [string, unknown]] : []), ...(skip ? [["skip", skip] as [string, unknown]] : []), ["limit", limit],
    ])};`;
  }
}

/** Every stored value that a key's text can stand for. Only looking tells which one it is. */
export const keyValues = (text: string) => meanings(text, []).map((m) => m.value);
