import type { Draft, DraftColumn, DraftTable, Problem } from "./design";
import type { DatabaseSnapshot } from "./metadata";
import { parseValue, type Node } from "./mongo/parse";
import { shellCall, shellCollection } from "./mongo/print";

/** Names that work in a validator, and with [] behind them as a list. "number" takes whole numbers and fractions alike. */
export const MONGO_TYPES = ["objectId", "string", "number", "int", "long", "double", "decimal", "bool", "date", "object", "array", "string[]", "objectId[]", "object[]", "uuid", "binData"];
export const MONGO_TYPE = /^(?:(?:objectId|string|number|int|long|double|decimal|bool|date|object|uuid|binData)(?:\[\])?|array)$/;

type Doc = Record<string, unknown>;
const isDoc = (v: unknown): v is Doc => Boolean(v) && typeof v === "object" && !Array.isArray(v) && !("_bsontype" in v!);
const bson = (type: string) => (type === "uuid" ? "binData" : type);
const rule = (type: string): Doc => (type.endsWith("[]") ? { bsonType: "array", items: { bsonType: bson(type.slice(0, -2)) } } : { bsonType: bson(type) });

/** What a rule says, with everything that isn't plain JSON kept exactly as it was written. */
function toPlain(node: Node, text: string): unknown {
  if (node.kind === "object") return Object.fromEntries(node.entries.map((e) => [e.key, toPlain(e.value, text)]));
  if (node.kind === "array") return node.items.map((n) => toPlain(n, text));
  if (node.kind === "string" || node.kind === "literal") return node.value;
  return { _bsontype: "Raw", text: text.slice(node.start, node.end) };
}

/**
 * Writes fields into a rule. A name like address.city goes inside address, and one inside a list goes into its items.
 * An object that has no line of its own in the design is required when something in it is.
 */
function describe(columns: DraftColumn[], into: Doc, named: Set<string>): Doc {
  const root: Doc = { ...into }, unnamed = new Set<string>();
  // Parents first, so address: object is there before address.city.
  for (const c of [...columns].sort((a, b) => a.name.split(".").length - b.name.split(".").length)) {
    let at = root;
    const path = c.name.split(".");
    path.forEach((name, i) => {
      const properties = (at.properties = { ...((at.properties as Doc) ?? {}) });
      const last = i === path.length - 1;
      const full = path.slice(0, i + 1).join(".");
      if (!last && !(name in properties) && !named.has(full)) unnamed.add(full);
      if (!c.nullable && (last || unnamed.has(full))) at.required = [...new Set([...((at.required as string[]) ?? []), name])];
      const here: Doc = { ...((properties[name] as Doc) ?? (last ? {} : { bsonType: "object" })) };
      properties[name] = here;
      if (last) Object.assign(here, rule(c.type.trim()));
      else if (isDoc(here.items) || here.bsonType === "array") at = here.items = { bsonType: "object", ...((here.items as Doc) ?? {}) };
      else at = here;
    });
  }
  // required reads best before the long list of properties.
  const tidy = (node: Doc): Doc => {
    const { bsonType, required, properties, items, ...rest } = node;
    return {
      ...(bsonType !== undefined ? { bsonType } : {}), ...(required !== undefined ? { required } : {}), ...rest,
      ...(isDoc(properties) ? { properties: Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, isDoc(v) ? tidy(v) : v])) } : {}), ...(isDoc(items) ? { items: tidy(items) } : {}),
    };
  };
  return tidy(root);
}

/**
 * The script for a design. MongoDB would make a collection with its first document, but then nothing would
 * check what goes in. So the fields are written down as rules, which the server holds every new document to.
 */
export function mongoScript(draft: Draft, snapshot: DatabaseSnapshot): string {
  const out: string[] = [], links: string[] = [];
  const pointing = new Set(draft.relations.filter((r) => !r.existing).map((r) => r.sourceColumn));
  for (const t of draft.tables) {
    const live = t.existing ? snapshot.tables.find((x) => x.id === t.id) : undefined;
    const named = new Set(t.columns.map((c) => c.name));
    const fresh = t.columns.filter((c) => !c.existing && !(c.name === "_id" && c.type.trim() === "objectId"));
    if (!t.existing) out.push(`${shellCall("db", [["createCollection", t.name, ...(fresh.length ? [{ validator: { $jsonSchema: describe(fresh, { bsonType: "object" }, named) } }] : [])]])};`);
    else if (fresh.length) {
      const written = live?.constraints.find((c) => c.type === "check")?.definition;
      const before = written ? (toPlain(parseValue(written), written) as Doc) : {};
      const validator = { ...before, $jsonSchema: describe(fresh, (before.$jsonSchema as Doc | undefined) ?? { bsonType: "object" }, named) };
      // "moderate" leaves documents alone that are there already and don't have the new field.
      out.push(`${shellCall("db", [["runCommand", { collMod: t.name, validator, ...(fresh.some((c) => !c.nullable) ? { validationLevel: "moderate" } : {}) }]])};`);
    }
    const index = (c: DraftColumn, options?: Doc) => `${shellCall(shellCollection(t.name), [["createIndex", { [c.name]: 1 }, ...(options ? [options] : [])]])};`;
    for (const c of t.columns) {
      if (c.name === "_id") continue;
      // Without "sparse" only one document could go without a value.
      if (c.unique && !c.existing) links.push(index(c, { unique: true, ...(c.nullable ? { sparse: true } : {}) }));
      else if (pointing.has(c.id) && !live?.indexes.some((i) => i.columns[0] === c.name && !i.predicate)) links.push(index(c));
    }
  }
  const note = pointing.size ? ["// MongoDB doesn't check that a reference exists. These indexes make following one fast."] : [];
  return [...out, ...(links.length ? [[...note, ...links].join("\n")] : [])].join("\n\n");
}

export function checkMongo(draft: Draft, snapshot: DatabaseSnapshot): Problem[] {
  const out: Problem[] = [];
  const live = new Set(snapshot.tables.map((t) => t.name));
  const names = new Map<string, number>();
  for (const t of draft.tables) names.set(t.name, (names.get(t.name) ?? 0) + 1);
  const fields = new Map<string, { t: DraftTable; c: DraftColumn }>();
  for (const t of draft.tables) {
    const label = t.name || "A collection", say = (text: string) => out.push({ tableId: t.id, text });
    if (!t.name.trim()) say("A collection has no name.");
    else if (!t.existing && (/[$\0]/.test(t.name) || t.name.startsWith("system.") || /^\.|\.$/.test(t.name))) say(`${t.name} can't be the name of a collection. It can't contain $, start with system. or begin or end with a dot.`);
    if (t.schema !== snapshot.database) say(`${label} must be in ${snapshot.database}, the database this connection opens.`);
    if (names.get(t.name)! > 1) say(`Two collections are named ${t.name}.`);
    if (!t.existing && live.has(t.name)) say(`${t.name} already exists in the database.`);
    const seen = new Set<string>(), type = new Map(t.columns.map((c) => [c.name, c.type.trim()]));
    for (const c of t.columns) {
      fields.set(c.id, { t, c });
      if (!c.name.trim()) say(`${label} has a field without a name.`);
      else if (seen.has(c.name)) say(`${label} has two fields named ${c.name}.`);
      seen.add(c.name);
      if (c.existing) continue;
      if (c.name.trim() && c.name.split(".").some((part) => !part || part.startsWith("$"))) say(`${label}.${c.name} can't be the name of a field. Dots lead into an object, as in address.city, and $ is for operators.`);
      if (!MONGO_TYPE.test(c.type.trim())) say(`${label}.${c.name || "field"} needs a type that MongoDB knows, such as string, date or objectId. Capitals matter.`);
      const parent = c.name.slice(0, Math.max(0, c.name.lastIndexOf(".")));
      if (parent && type.has(parent) && !/\bobject\b|^array$/.test(type.get(parent)!)) say(`${label}.${c.name} is inside ${parent}, so ${parent} has to be an object.`);
      if (c.default.trim()) say(`${label}.${c.name} has a default, but MongoDB doesn't fill in values. Set it in your application.`);
    }
  }
  for (const r of draft.relations) {
    const from = fields.get(r.sourceColumn), to = fields.get(r.targetColumn);
    if (!from || !to || r.existing) continue;
    if (to.c.name !== "_id" && !to.c.unique) out.push({ tableId: to.t.id, text: `${from.t.name}.${from.c.name} points to ${to.t.name}.${to.c.name}, which must be _id or unique.` });
    if (from.c.type.trim().replace(/\[\]$/, "") !== to.c.type.trim()) out.push({ tableId: from.t.id, text: `${from.t.name}.${from.c.name} is ${from.c.type}, but ${to.t.name}.${to.c.name} is ${to.c.type}. MongoDB never matches values of different types.` });
  }
  return out;
}
