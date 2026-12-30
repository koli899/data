/** Writes values the way MongoDB's shell does, so what the app shows can be pasted into it and back. */

/** Only what printing needs to know about the driver's types. The driver itself stays on the server. */
type Bson = { _bsontype: string; toString(radix?: string | number): string; [key: string]: unknown };
const isBson = (v: object): v is Bson => typeof (v as Bson)._bsontype === "string";

const BARE = /^[A-Za-z_$][\w$]*$/;
export const shellKey = (key: string) => (BARE.test(key) ? key : JSON.stringify(key));
/** db.orders, or db.getCollection("order-items") when a dot can't reach it. */
export const shellCollection = (name: string) => (/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(name) && !RESERVED.has(name.split(".")[0]) ? `db.${name}` : `db.getCollection(${JSON.stringify(name)})`);
/** Names that db already uses for something else. */
const RESERVED = new Set("getCollection getCollectionNames getCollectionInfos getSiblingDB getName getMongo stats version serverStatus hello runCommand adminCommand aggregate createCollection createView dropDatabase help watch constructor toString valueOf hasOwnProperty isPrototypeOf propertyIsEnumerable toLocaleString".split(" "));

function leaf(value: unknown): string | null {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "new Date(NaN)" : `ISODate("${value.toISOString()}")`;
  if (value instanceof RegExp) return String(value);
  if (typeof value !== "object" || !isBson(value)) return null;
  const text = () => value.toString();
  switch (value._bsontype) {
    case "ObjectId": return `ObjectId("${text()}")`;
    case "Int32": case "Double": return text();
    case "Long": return `NumberLong("${text()}")`;
    case "Decimal128": return `NumberDecimal("${text()}")`;
    case "Binary": return value.sub_type === 4 ? `UUID("${uuidText(value.toString("hex"))}")` : `HexData(${Number(value.sub_type)}, "${value.toString("hex")}")`;
    case "Timestamp": return `Timestamp({ t: ${Number((value as unknown as { t: number }).t)}, i: ${Number((value as unknown as { i: number }).i)} })`;
    case "BSONRegExp": return `/${String(value.pattern).replace(/\\[\s\S]|\/|\n/g, (m) => (m === "/" ? "\\/" : m === "\n" ? "\\n" : m)) || "(?:)"}/${String(value.options)}`;
    // Text taken over from a statement as it was.
    case "Raw": return String(value.text);
    case "MinKey": return "MinKey()";
    case "MaxKey": return "MaxKey()";
    default: return JSON.stringify(text());
  }
}

/** 32 digits with the usual dashes. */
export const uuidText = (hex: string) => hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

/** A statement: db.orders.find({ paid: true }).limit(10), with a call per line when it gets long. */
export function shellCall(start: string, calls: [name: string, ...args: unknown[]][]): string {
  const say = ([name, ...args]: [string, ...unknown[]], width: number) => `.${name}(${args.map((a) => toShell(a, width)).join(", ")})`;
  const flat = start + calls.map((c) => say(c, Infinity)).join("");
  return flat.length <= 80 ? flat : start + calls.map((c, i) => (i ? "\n  " : "") + say(c, 76)).join("");
}

/** Every document with the ones it refers to beside it, in a new field that no other field is named after. */
export function shellLookup(source: string, field: string, target: string, targetField: string, taken: Iterable<string>): string {
  const names = new Set(taken);
  let as = target.replace(/[.$]/g, "_");
  while (names.has(as)) as = `${as}_found`;
  return `${shellCall(shellCollection(source), [["aggregate", [{ $lookup: { from: target, localField: field, foreignField: targetField, as } }, { $limit: 100 }]]])};`;
}

/** One line when it fits, otherwise one entry per line. */
export function toShell(value: unknown, width = 76, indent = ""): string {
  const simple = leaf(value);
  if (simple !== null) return simple;
  const list = Array.isArray(value);
  const entries = list ? value.map((v) => [null, v] as const) : Object.entries(value as object);
  if (!entries.length) return list ? "[]" : "{}";
  const part = (inner: string, room: number) => entries.map(([k, v]) => (k === null ? "" : `${shellKey(k)}: `) + toShell(v, room, inner));
  const flat = part("", Infinity);
  const line = list ? `[${flat.join(", ")}]` : `{ ${flat.join(", ")} }`;
  if (width === Infinity || (indent.length + line.length <= width && !line.includes("\n"))) return line;
  const inner = `${indent}  `;
  const lines = part(inner, width).map((p) => inner + p).join(",\n");
  return `${list ? "[" : "{"}\n${lines}\n${indent}${list ? "]" : "}"}`;
}
