import "server-only";
import { Binary, BSONRegExp, Code, Decimal128, Double, Int32, Long, MaxKey, MinKey, ObjectId, Timestamp, UUID } from "mongodb";
import type { Cell, ResultColumn } from "@/shared/browse";
import type { TypeFamily } from "@/shared/metadata";
import { toShell, uuidText } from "@/shared/mongo/print";
import type { Node } from "@/shared/mongo/parse";
import { ShellSyntaxError } from "@/shared/mongo/parse";

export type Doc = Record<string, unknown>;

/** The type of a value, by the names MongoDB itself uses in $type and in validators. */
export function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "missing";
  switch (typeof value) {
    case "string": return "string";
    case "boolean": return "bool";
    case "number": return Number.isInteger(value) ? "int" : "double";
  }
  if (value instanceof Date) return "date";
  if (Array.isArray(value)) return "array";
  switch ((value as { _bsontype?: string })._bsontype) {
    case "ObjectId": return "objectId";
    case "Int32": return "int";
    case "Double": return "double";
    case "Long": return "long";
    case "Decimal128": return "decimal";
    case "Binary": return (value as Binary).sub_type === Binary.SUBTYPE_UUID && (value as Binary).length() === 16 ? "uuid" : "binData";
    case "BSONRegExp": return "regex";
    case "Timestamp": return "timestamp";
    case "Code": return "javascript";
    case "BSONSymbol": return "symbol";
    case "MinKey": return "minKey";
    case "MaxKey": return "maxKey";
    case "DBRef": return "dbRef";
  }
  return "object";
}

const FAMILIES: Record<string, TypeFamily> = {
  string: "text", symbol: "text", int: "number", double: "number", long: "number", decimal: "number", bool: "boolean", date: "datetime",
  objectId: "uuid", uuid: "uuid", object: "json", dbRef: "json", array: "array", binData: "binary",
};
/** How a set of types is shown. Kinds that don't go together have no family of their own. */
export function familyOf(types: Iterable<string>): TypeFamily {
  const families = new Set([...types].filter((t) => t !== "null" && t !== "missing").map((t) => (t.endsWith("[]") ? (t === "object[]" ? "json" : "array") : (FAMILIES[t] ?? "other"))));
  return families.size === 1 ? [...families][0] : "other";
}

const dateText = (date: Date) => (Number.isNaN(date.getTime()) ? "date out of range" : date.toISOString());
const wrap = (key: string, value: string) => `{${JSON.stringify(key)}:${JSON.stringify(value)}}`;

/**
 * A value as JSON. Types that JSON doesn't have are wrapped as in MongoDB's Extended JSON, so nothing is
 * lost and tools can read it back. Stops soon after `limit`, so a text longer than that is known to be cut.
 */
export function toJsonText(value: unknown, limit = Infinity): string {
  let out = "";
  const list = <T>(open: string, items: Iterable<T>, close: string, one: (item: T) => void) => {
    out += open;
    let first = true;
    for (const item of items) {
      if (out.length > limit) return;
      if (!first) out += ",";
      first = false;
      one(item);
    }
    out += close;
  };
  const add = (v: unknown) => {
    if (v === null || v === undefined) { out += "null"; return; }
    if (typeof v === "string" || typeof v === "boolean") { out += JSON.stringify(v); return; }
    if (Array.isArray(v)) return list("[", v, "]", add);
    const type = typeOf(v);
    if (type === "object" || type === "dbRef") {
      return list("{", Object.entries(type === "dbRef" ? (v as { toJSON(): Doc }).toJSON() : (v as Doc)), "}", ([key, item]) => { out += `${JSON.stringify(key)}:`; add(item); });
    }
    out += leafJson(v, type);
  };
  add(value);
  return out;
}

function leafJson(value: unknown, type: string): string {
  const text = toCellText(value) ?? "";
  switch (type) {
    case "int": return text;
    case "double": return Number.isFinite(Number(text)) ? text : wrap("$numberDouble", text);
    case "long": return Number.isSafeInteger(Number(text)) ? text : wrap("$numberLong", text);
    case "decimal": return wrap("$numberDecimal", text);
    case "date": return wrap("$date", text);
    case "objectId": return wrap("$oid", text);
    case "uuid": return wrap("$uuid", text);
    case "binData": return `{"$binary":{"base64":${JSON.stringify((value as Binary).toString("base64"))},"subType":"${(value as Binary).sub_type.toString(16).padStart(2, "0")}"}}`;
    case "regex": return `{"$regularExpression":{"pattern":${JSON.stringify((value as BSONRegExp).pattern)},"options":${JSON.stringify((value as BSONRegExp).options)}}}`;
    case "timestamp": return `{"$timestamp":{"t":${(value as Timestamp).t},"i":${(value as Timestamp).i}}}`;
    case "minKey": return `{"$minKey":1}`;
    case "maxKey": return `{"$maxKey":1}`;
    case "javascript": return wrap("$code", (value as Code).code);
    default: return JSON.stringify(text);
  }
}

/** A value as one cell. Numbers and ids are written out by their own types, so no digit is lost on the way. */
export function toCellText(value: unknown, limit = Infinity): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (value instanceof Date) return dateText(value);
  if (typeof value !== "object") return String(value);
  switch (typeOf(value)) {
    case "int": case "double": case "long": case "decimal": case "objectId": case "symbol": return String(value);
    case "uuid": return uuidText((value as Binary).toString("hex"));
    case "binData": { const b = value as Binary; return `0x${Buffer.from(b.buffer.buffer, b.buffer.byteOffset, Math.min(b.length(), limit === Infinity ? b.length() : limit)).toString("hex")}`; }
    case "regex": case "timestamp": case "minKey": case "maxKey": return toShell(value);
    case "javascript": return (value as Code).code;
  }
  return toJsonText(value, limit);
}

/** "string", "objectId[]" or "string | int", with the most common one first. */
export function typeLabel(counts: Map<string, number>): string {
  // An empty list adds nothing to what the others hold.
  const lists = [...counts.keys()].some((t) => t.endsWith("[]"));
  const types = [...counts].filter(([t]) => t !== "null" && !(lists && t === "array")).sort((a, b) => b[1] - a[1]).map(([t]) => t);
  return types.length ? types.slice(0, 4).join(" | ") + (types.length > 4 ? " | …" : "") : "null";
}
/** An array says what it holds. */
export function detailedType(value: unknown): string[] {
  if (!Array.isArray(value)) return [typeOf(value)];
  const inner = new Set(value.slice(0, 200).map(typeOf).filter((t) => t !== "null" && t !== "missing"));
  return inner.size === 0 ? ["array"] : [...inner].map((t) => `${t}[]`);
}

type Known = Pick<ResultColumn, "name" | "type" | "family">;
/**
 * Documents as rows. Each field that occurs becomes a column, in the order the documents introduce them.
 * Values are cut as they come in, so a page of huge documents doesn't have to fit in memory at once.
 */
export class Sheet {
  private readonly at = new Map<string, number>();
  private readonly types: Map<string, number>[] = [];
  private readonly rows: Cell[][] = [];
  private readonly cut: string[] = [];
  /** Characters kept so far. */
  size = 0;

  constructor(private readonly limit: number, private readonly known: Known[] = []) {
    for (const k of known) this.column(k.name);
  }

  get length() {
    return this.rows.length;
  }

  private column(name: string) {
    let i = this.at.get(name);
    if (i === undefined) { i = this.at.size; this.at.set(name, i); this.types.push(new Map()); }
    return i;
  }

  add(doc: Doc) {
    const row: Cell[] = [];
    for (const [key, value] of Object.entries(doc)) {
      const i = this.column(key);
      for (const t of detailedType(value)) this.types[i].set(t, (this.types[i].get(t) ?? 0) + 1);
      let text = toCellText(value, this.limit);
      if (text !== null && text.length > this.limit) { text = text.slice(0, this.limit); this.cut.push(`${this.rows.length}:${i}`); }
      row[i] = text;
      this.size += text?.length ?? 0;
    }
    this.rows.push(row);
  }

  finish(): { columns: ResultColumn[]; rows: Cell[][]; truncated: string[] } {
    const columns = [...this.at.keys()].map((name, i): ResultColumn => {
      const known = this.known[i], seen = [...this.types[i].keys()].filter((t) => t !== "null");
      if (known && seen.every((t) => known.type.split(" | ").includes(t) || (t === "array" && known.type.includes("[]")))) return { name, type: known.type, family: known.family };
      return { name, type: typeLabel(this.types[i]), family: familyOf(seen) };
    });
    return { columns, rows: this.rows.map((row) => columns.map((_, i) => row[i] ?? null)), truncated: this.cut };
  }
}
const stop = (node: Node, message: string, hint: string | null = null): never => { throw new ShellSyntaxError(message, node.start, hint); };
export const HEX_ID = /^[\da-f]{24}$/i;
export const UUID_TEXT = /^[\da-f]{8}-?[\da-f]{4}-?[\da-f]{4}-?[\da-f]{4}-?[\da-f]{12}$/i;

/** 2026-01-31, optionally with a time. Without a zone it means UTC, which is how MongoDB keeps dates. */
export function readDate(text: string): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?)\s*(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(text.trim());
  if (!m) return null;
  const day = new Date(`${m[1]}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== m[1]) return null;
  const zone = m[3] ? (m[3].toUpperCase() === "Z" ? "Z" : m[3].includes(":") ? m[3] : `${m[3].slice(0, 3)}:${m[3].slice(3)}`) : "Z";
  const date = new Date(`${m[1]}T${(m[2] ?? "00:00").replace(/(\.\d{3})\d+$/, "$1")}${zone}`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function make(node: Extract<Node, { kind: "make" }>): unknown {
  const [first, second] = node.args;
  const text = first?.kind === "string" ? first.value : first?.kind === "number" ? first.raw : null;
  const whole = () => (text !== null && /^[+-]?\d+$/.test(text.trim()) ? text.trim() : stop(node, "This needs a whole number."));
  switch (node.type) {
    case "objectId":
      if (!first) return new ObjectId();
      return text !== null && HEX_ID.test(text) ? new ObjectId(text) : stop(first, "An ObjectId has 24 characters, from 0 to 9 and a to f.");
    case "date": {
      if (!first) return new Date();
      if (first.kind === "number") return new Date(Number(first.raw));
      if (node.args.length > 1) return stop(node, "Write the date as text.", 'For example ISODate("2026-01-31").');
      return (text !== null && readDate(text)) || stop(first, "This isn't a date Quarry can read.", 'Write it like "2026-01-31" or "2026-01-31T14:30:00Z".');
    }
    case "int": { const n = Number(whole()); return Math.abs(n) <= 2 ** 31 ? new Int32(n) : stop(node, "This number is too large for NumberInt.", "Use NumberLong(\"...\")."); }
    case "long": { const n = BigInt(whole()); return n >= BigInt("-9223372036854775808") && n <= BigInt("9223372036854775807") ? Long.fromBigInt(n) : stop(node, "This number is too large for NumberLong."); }
    case "double": return new Double(Number(text));
    case "decimal": try { return Decimal128.fromString(text ?? ""); } catch { return stop(node, "This isn't a decimal number."); }
    case "uuid": if (!first) return new UUID(); return text !== null && UUID_TEXT.test(text) ? new UUID(text) : stop(first, "This isn't a UUID.");
    case "binData": case "hexData": {
      const data = second?.kind === "string" ? second.value : null;
      if (first?.kind !== "number" || data === null) return stop(node, "Binary data needs a type and text, as in BinData(0, \"...\").");
      return new Binary(Buffer.from(data, node.type === "binData" ? "base64" : "hex"), Number(first.raw));
    }
    case "timestamp": {
      const part = (key: string, at: number) => { const n = first?.kind === "object" ? first.entries.find((e) => e.key === key)?.value : node.args[at]; return n?.kind === "number" ? Number(n.raw) : 0; };
      return new Timestamp({ t: part("t", 0), i: part("i", 1) });
    }
    case "minKey": return new MinKey();
    case "maxKey": return new MaxKey();
    case "regex": return text !== null ? regex(node, text, second?.kind === "string" ? second.value : "") : stop(node, "RegExp needs a pattern in quotes.");
  }
  return stop(node, "Quarry doesn't know this type.");
}

function regex(node: Node, pattern: string, flags: string) {
  if (/[^imsxu]/.test(flags)) stop(node, `MongoDB doesn't know the flag “${/[^imsxu]/.exec(flags)![0]}”.`, "Use i, m, s, x or u.");
  return new BSONRegExp(pattern, flags);
}

/** Turns what was read into values to send. Key order is kept, because MongoDB cares about it. */
export function toBson(node: Node): unknown {
  switch (node.kind) {
    case "string": case "literal": return node.value;
    case "number": {
      const n = Number(node.raw);
      // A whole number too large for JavaScript would silently lose digits.
      if (/^-?\d+$/.test(node.raw) && !Number.isSafeInteger(n)) {
        const big = BigInt(node.raw);
        if (big >= BigInt("-9223372036854775808") && big <= BigInt("9223372036854775807")) return Long.fromBigInt(big);
      }
      return n;
    }
    case "array": return node.items.map(toBson);
    case "object": {
      const entries = node.entries.map((e) => [e.key, toBson(e.value)] as const);
      // JavaScript moves keys that look like numbers to the front. A Map leaves them where they are.
      return entries.length > 1 && entries.some(([k]) => /^\d+$/.test(k)) ? new Map(entries) : Object.fromEntries(entries);
    }
    case "regex": return regex(node, node.pattern, node.flags);
    case "make": return make(node);
  }
}
