import "server-only";
import type { ColumnMeta } from "@/shared/metadata";
import { detailedType, familyOf, typeLabel, typeOf, type Doc } from "./values";

/** Enough for real documents, and a stop for those that use ids or dates as field names. */
const MAX_DEPTH = 5, MAX_KEYS = 60, MAX_FIELDS = 600, KEPT_VALUES = 24, FEW = 12;

export type Field = {
  path: string; depth: number; lists: string[];
  /** Documents that have a value here, and how many of each type were seen. */
  docs: number; types: Map<string, number>;
  children: Map<string, Field>;
  /** The same fields in the order of the documents. One that most of them lack still belongs next to its neighbours. */
  order: Field[];
  /** Single values, to look for references and categories. */
  values: Map<string, unknown>; distinct: Set<string>; counted: number;
};
const field = (path: string, depth: number, lists: string[]): Field => ({ path, depth, lists, docs: 0, types: new Map(), children: new Map(), order: [], values: new Map(), distinct: new Set(), counted: 0 });
const REFERENCE = new Set(["objectId", "uuid", "string", "int", "long"]);

/** How many fields a document has, with those inside its objects. */
const fieldsIn = (value: unknown, depth = 0): number =>
  depth < MAX_DEPTH && typeOf(value) === "object" ? Object.values(value as Doc).reduce<number>((n, inner) => n + 1 + fieldsIn(inner, depth + 1), 0) : 0;

/** Reads documents into a tree of fields. Lists don't get a level of their own: MongoDB reaches items.sku without saying which item. */
export class FieldTree {
  readonly root = field("", 0, []);
  total = 0;

  /** The most complete documents come first. They show best which field follows which, so the order doesn't depend on chance. */
  addAll(docs: Doc[]) {
    for (const { doc } of docs.map((doc) => ({ doc, size: fieldsIn(doc) })).sort((a, b) => b.size - a.size)) this.add(doc);
  }

  private add(doc: Doc) {
    this.total++;
    const seen = new Set<Field>();
    this.read(this.root, doc, seen);
    for (const f of seen) f.docs++;
  }

  private read(into: Field, doc: Doc, seen: Set<Field>) {
    let before: Field | null = null;
    for (const [key, value] of Object.entries(doc)) {
      // A name with a dot can't be told apart from a path, and one with a $ from an operator. Those are only shown as part of their parent.
      if (!key || key.includes(".") || key.startsWith("$")) continue;
      let f: Field | undefined = into.children.get(key);
      if (!f) {
        if (into.children.size >= MAX_KEYS * 5) continue;
        f = field(into.path ? `${into.path}.${key}` : key, into.depth + 1, into.lists);
        into.children.set(key, f);
        into.order.splice(before ? into.order.indexOf(before) + 1 : 0, 0, f);
      }
      before = f;
      if (value === null || value === undefined) { f.types.set("null", (f.types.get("null") ?? 0) + 1); continue; }
      seen.add(f);
      for (const type of detailedType(value)) f.types.set(type, (f.types.get(type) ?? 0) + 1);
      this.look(f, value, seen);
    }
  }

  private look(f: Field, value: unknown, seen: Set<Field>) {
    if (Array.isArray(value)) {
      if (f.lists.at(-1) !== f.path) f.lists = [...f.lists, f.path];
      for (const item of value.slice(0, 50)) if (!Array.isArray(item)) this.look(f, item, seen);
      return;
    }
    const type = typeOf(value);
    if (type === "object") { if (f.depth < MAX_DEPTH) this.read(f, value as Doc, seen); return; }
    f.counted++;
    if (type === "string" && (value as string).length > 200) { f.distinct.add(`\0${f.counted}`); return; }
    if (!REFERENCE.has(type)) return;
    const key = `${type}:${String(value)}`;
    f.distinct.add(key);
    if (f.values.size < KEPT_VALUES) f.values.set(key, value);
  }

  /** Fields in the order documents introduce them, each followed by what's inside it. */
  list(): Field[] {
    const out: Field[] = [];
    const walk = (parent: Field) => {
      // Hundreds of different names mean the names are data, as in { "2026-01-01": 12, "2026-01-02": 9 }.
      if (parent !== this.root && parent.children.size > MAX_KEYS) return;
      for (const child of parent.order) {
        if (out.length >= MAX_FIELDS) return;
        out.push(child);
        walk(child);
      }
    };
    walk(this.root);
    const id = out.findIndex((f) => f.path === "_id");
    if (id > 0) out.unshift(...out.splice(id, 1));
    return out;
  }
}

export type Rule = { types: string[]; choices: string[] | null; required: boolean; comment: string | null };

const RULE_TYPES: Record<string, string> = { integer: "int", number: "double", boolean: "bool" };
/** What a collection's own validator says about its fields. */
export function readRules(schema: unknown): Map<string, Rule> {
  const rules = new Map<string, Rule>();
  const walk = (node: unknown, path: string, required: boolean, depth: number) => {
    if (!node || typeof node !== "object" || depth > MAX_DEPTH) return;
    const n = node as Record<string, unknown>;
    const given = [n.bsonType ?? n.type ?? []].flat().map(String).map((t) => RULE_TYPES[t] ?? t);
    const items = (n.items ?? {}) as Record<string, unknown>, inner = [items.bsonType ?? items.type ?? []].flat().map(String).map((t) => RULE_TYPES[t] ?? t);
    const listed = Array.isArray(n.enum) ? n.enum.filter((v): v is string => typeof v === "string") : [];
    if (path) {
      rules.set(path, {
        types: given.flatMap((t) => (t === "array" && inner.length ? inner.map((i) => `${i}[]`) : [t])),
        choices: listed.length ? listed.slice(0, 200) : null, required: required && !given.includes("null"),
        comment: typeof n.description === "string" ? n.description : typeof n.title === "string" ? n.title : null,
      });
    }
    const below = given.includes("array") ? items : n;
    const must = new Set(Array.isArray(below.required) ? below.required : []);
    for (const [key, child] of Object.entries((below.properties ?? {}) as Doc)) if (!key.includes(".")) walk(child, path ? `${path}.${key}` : key, must.has(key), depth + 1);
  };
  walk(schema, "", true, 0);
  return rules;
}

export function toColumns(tree: FieldTree, rules: Map<string, Rule>): ColumnMeta[] {
  const columns: ColumnMeta[] = [];
  const add = (path: string, f: Field | null) => {
    const rule = rules.get(path), types = f ? [...f.types.keys()].filter((t) => t !== "null") : [];
    const shown = types.length ? types : (rule?.types.filter((t) => t !== "null") ?? []);
    const family = familyOf(shown), seen = f && tree.total ? f.docs / tree.total : undefined;
    const above = columns.find((c) => c.name === path.slice(0, Math.max(0, path.lastIndexOf("."))))?.lists ?? [];
    const lists = f?.lists ?? (shown.some((t) => t === "array" || t.endsWith("[]")) ? [...above, path] : above);
    const repeated = f !== null && f.counted >= 30 && f.distinct.size <= FEW && f.distinct.size > 1;
    columns.push({
      name: path, position: columns.length + 1, type: types.length ? typeLabel(f!.types) : shown.join(" | ") || "null", family: rule?.choices && family === "text" ? "enum" : family,
      nullable: !(rule?.required || path === "_id" || (seen === 1 && tree.total > 0 && !rules.size)), default: null, generated: null, identity: false,
      enumValues: rule?.choices ?? null, comment: rule?.comment ?? null,
      ...(path.includes(".") ? { nested: true as const } : {}), ...(lists.length ? { lists } : {}), ...(seen !== undefined ? { seen } : {}),
      ...(repeated && family === "text" ? { few: true as const } : {}),
    });
  };
  const fields = tree.list(), known = new Set(fields.map((f) => f.path));
  // A rule can describe a field that no sampled document has.
  const extra = [...rules.keys()].filter((path) => !known.has(path));
  for (const f of fields) {
    add(f.path, f);
    for (const path of extra.filter((p) => p.startsWith(`${f.path}.`) && !p.slice(f.path.length + 1).includes("."))) add(path, null);
  }
  for (const path of extra.filter((p) => !p.includes("."))) for (const p of [path, ...extra.filter((x) => x.startsWith(`${path}.`))]) add(p, null);
  if (!columns.length) columns.push({ name: "_id", position: 1, type: "objectId", family: "uuid", nullable: false, default: null, generated: null, identity: false, enumValues: null, comment: null });
  return columns;
}
