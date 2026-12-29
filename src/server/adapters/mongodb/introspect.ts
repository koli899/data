import "server-only";
import type { Document } from "mongodb";
import { isView, tableId, type ColumnMeta, type ConstraintMeta, type DatabaseSnapshot, type DependencyMeta, type IndexMeta, type RelationMeta, type TableKind, type TableMeta } from "@/shared/metadata";
import { toShell } from "@/shared/mongo/print";
import { createIndexText, indexKeys } from "./ddl";
import type { MongoSession } from "./executor";
import { FieldTree, readRules, toColumns, type Field } from "./fields";
import { typeOf, type Doc } from "./values";

/** Documents to look at. The more, the smaller the chance that a rare field comes and goes from one refresh to the next. */
const SAMPLE = 100, LARGE_SAMPLE = 500, NEWEST = 20, AT_ONCE = 4;
/** Bytes a large sample may add up to. */
const SAMPLE_BYTES = 4_000_000;
/** After this long, collections that haven't been looked at are listed with what their rules say. */
const LOOK_BUDGET_MS = 30_000;
/** How many values of a field are looked up to see whether it refers to another collection. */
const LOOKUPS = 12;

type Listed = { name: string; type?: string; options?: Doc; info?: Doc };
type Seen = { table: TableMeta; fields: Field[] };

/** A few at a time: enough to be quick, without taking every connection. */
async function each<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await work(items[i]); }
  }));
  return out;
}

/** An empty answer when this user may not ask. Statistics are nice to have, not a reason to fail. */
const optional = <T>(asking: Promise<T>, otherwise: T): Promise<T> =>
  asking.catch((error: { code?: unknown; name?: string }) => {
    if (error?.name === "MongoServerError" && ![11601, 11600, 11602].includes(Number(error.code))) return otherwise;
    throw error;
  });

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const sum = (docs: Doc[], pick: (d: Doc) => unknown) => docs.reduce<number | null>((n, d) => { const v = num(pick(d)); return v === null ? n : (n ?? 0) + v; }, null);

/** Both are sampled: random documents show the variety, and the newest ones how documents look today. */
async function sample(s: MongoSession, name: string, kind: TableKind, count: number | null, bytes: number | null): Promise<Doc[]> {
  const collection = s.db().collection<Doc>(name), { session } = s.options;
  const limits = { session, maxTimeMS: 4_000 };
  // A view runs its whole pipeline for a random pick, so there the first documents have to do.
  const first = (size: number) => optional(collection.find({}, limits).limit(size).toArray(), []);
  if (kind !== "table") return first(SAMPLE);
  const size = count && bytes ? Math.max(SAMPLE, Math.min(LARGE_SAMPLE, Math.floor(SAMPLE_BYTES / (bytes / count)))) : SAMPLE;
  if (count !== null && count <= size) return first(size);
  const pick = (n: number) => optional(collection.aggregate<Doc>([{ $sample: { size: n } }], limits).toArray(), null);
  const picked = (await pick(size)) ?? (size > SAMPLE ? await pick(SAMPLE) : null);
  if (!picked) return first(SAMPLE);
  const newest = await optional(collection.find({}, limits).sort({ _id: -1 }).limit(NEWEST).toArray(), []);
  const have = new Set(picked.map((d) => String(d._id)));
  return [...picked, ...newest.filter((d) => !have.has(String(d._id)))];
}

const DAY = 86_400;
const period = (seconds: number) => (seconds % DAY === 0 && seconds ? `${seconds / DAY} ${seconds === DAY ? "day" : "days"}` : seconds % 3600 === 0 && seconds ? `${seconds / 3600} h` : `${seconds} s`);

function toIndex(collection: string, index: Doc, sizes: Doc, uses: Map<string, number>): IndexMeta {
  const name = String(index.name), keys = indexKeys(index), ways = Object.values(keys);
  const ttl = num(index.expireAfterSeconds);
  const special = ways.find((w): w is string => typeof w === "string");
  const only = [index.partialFilterExpression ? toShell(index.partialFilterExpression, Infinity) : null, index.sparse ? "the field exists" : null].filter(Boolean).join(" and ");
  return {
    name, method: `${Object.keys(keys).some((k) => k.endsWith("$**")) ? "wildcard" : (special ?? "btree")}${ttl !== null ? `, expires after ${period(ttl)}` : ""}${index.hidden ? ", hidden" : ""}`,
    columns: Object.keys(keys), unique: index.unique === true || name === "_id_", primary: name === "_id_" || index.clustered === true, valid: true, predicate: only || null,
    definition: name === "_id_" ? "MongoDB makes this index itself." : createIndexText(collection, index), sizeBytes: num(sizes[name]), scans: uses.get(name) ?? null,
  };
}

/** Collections that a pipeline reads, however deep they are named. */
export function readsFrom(pipeline: unknown): string[] {
  const out = new Set<string>();
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object" || node instanceof Date || "_bsontype" in node) return;
    for (const [key, value] of Object.entries(node)) {
      if (key === "$lookup" || key === "$graphLookup") { const from = (value as Doc)?.from; if (typeof from === "string") out.add(from); }
      if (key === "$unionWith") { const from = typeof value === "string" ? value : (value as Doc)?.coll; if (typeof from === "string") out.add(from); }
      walk(value);
    }
  };
  walk(pipeline);
  return [...out];
}

export async function introspectMongo(s: MongoSession, database: string, about: { version: string; readOnly: boolean }): Promise<DatabaseSnapshot> {
  const db = s.db(), started = Date.now();
  const id = (name: string) => tableId(database, name);
  const listed = (await db.listCollections({}, { session: s.options.session, promoteValues: true, authorizedCollections: true, nameOnly: false } as object).toArray().catch(async (error) => {
    // Someone who may only read a few collections is allowed to list their names, and nothing more.
    if ((error as { code?: unknown }).code !== 13) throw error;
    return db.listCollections({}, { session: s.options.session, nameOnly: true, authorizedCollections: true }).toArray();
  }) as Listed[]).filter((c) => !c.name.startsWith("system.")).sort((a, b) => a.name.localeCompare(b.name));

  const dependencies: DependencyMeta[] = [];
  const known = new Set(listed.map((c) => c.name));
  const seen = await each(listed, async ({ name, type, options = {} }): Promise<Seen> => {
    const kind: TableKind = type === "view" ? "view" : type === "timeseries" ? "timeseries" : "table";
    const rules = readRules((options.validator as Doc | undefined)?.$jsonSchema);
    const late = Date.now() - started > LOOK_BUDGET_MS;
    const ask = { session: s.options.session, promoteValues: true, maxTimeMS: 5_000 };
    const [stats, plain] = kind === "view" || late ? [[], []] : await Promise.all([
      optional(db.collection(name).aggregate<Doc>([{ $collStats: { storageStats: {} } }, { $project: { "storageStats.count": 1, "storageStats.size": 1, "storageStats.storageSize": 1, "storageStats.totalIndexSize": 1, "storageStats.indexSizes": 1 } }], ask).toArray(), []),
      optional(db.collection(name).listIndexes(ask).toArray() as Promise<Doc[]>, []),
    ]);
    const usage = plain.length > 0 ? await optional(db.collection(name).aggregate<Doc>([{ $indexStats: {} }], ask).toArray(), []) : [];
    const uses = new Map<string, number>();
    // On a sharded cluster every shard counts for itself.
    for (const u of usage) uses.set(String(u.name), (uses.get(String(u.name)) ?? 0) + Number((u.accesses as Doc)?.ops ?? 0));
    const storage = stats.map((d) => (d.storageStats ?? {}) as Doc);
    const sizes: Doc = {};
    for (const part of storage) for (const [k, v] of Object.entries((part.indexSizes ?? {}) as Doc)) sizes[k] = (num(sizes[k]) ?? 0) + Number(v);
    const data = sum(storage, (d) => d.storageSize), indexBytes = sum(storage, (d) => d.totalIndexSize);
    let count = kind === "table" ? sum(storage, (d) => d.count) : null;
    // The storage of a time series holds bundles of measurements, so its own count means nothing to people.
    if (kind === "timeseries" && !late) count = num((await optional(db.collection(name).aggregate<Doc>([{ $count: "n" }], { ...ask, maxTimeMS: 2_000 }).toArray(), []))[0]?.n);

    const tree = new FieldTree();
    if (!late) tree.addAll(await sample(s, name, kind, count, sum(storage, (d) => d.size)));
    const columns = toColumns(tree, rules);
    const indexes = plain.map((i) => toIndex(name, i, sizes, uses));
    const constraints: ConstraintMeta[] = [];
    const validator = options.validator as Doc | undefined;
    if (validator && Object.keys(validator).length) constraints.push({ name: options.validationAction === "warn" ? "Validator (only warns)" : "Validator", type: "check", columns: [...rules.keys()].filter((k) => !k.includes(".")), definition: toShell(validator, 100) });
    if (kind === "view") for (const from of new Set([String(options.viewOn), ...readsFrom(options.pipeline)])) if (known.has(from) && from !== name) dependencies.push({ source: id(name), target: id(from) });
    const cap = options.capped ? `Keeps the newest ${options.max ? `${Number(options.max).toLocaleString("en")} documents` : `${Math.round(Number(options.size) / 1024).toLocaleString("en")} KB`}` : null;
    return {
      fields: tree.list(),
      table: {
        id: id(name), schema: database, name, kind, comment: cap, rowEstimate: count, sizeBytes: data === null ? null : data + (indexBytes ?? 0), indexBytes, partitions: 0,
        columns, primaryKey: kind === "table" ? ["_id"] : [], indexes, constraints, junction: false,
      },
    };
  });

  const relations = await findReferences(s, seen);
  const [{ databases = [] }, stats, status] = await Promise.all([
    optional(s.command({ listDatabases: 1 }), {} as Document),
    optional(s.command({ dbStats: 1 }, database), {} as Document),
    optional(s.command({ connectionStatus: 1 }), {} as Document),
  ]);
  const total = (num(stats.storageSize) ?? 0) + (num(stats.indexSize) ?? 0);
  return {
    engine: "mongodb", version: about.version, database, user: status.authInfo?.authenticatedUsers?.[0]?.user ?? "", sizeBytes: stats.storageSize === undefined ? null : total,
    isReplica: about.readOnly, capturedAt: new Date().toISOString(), schemas: [{ name: database, comment: null }],
    tables: seen.map((t) => t.table), relations, dependencies,
    siblings: (databases as Doc[]).filter((d) => d.name === database || !["admin", "local", "config"].includes(String(d.name))).map((d) => ({ name: String(d.name), sizeBytes: num(d.sizeOnDisk), current: d.name === database })),
  };
}

/** customers, customer, Customer and customerId should all come down to the same word. */
const stem = (word: string) => {
  const w = word.toLowerCase().replace(/[^a-z\d]/g, "");
  return w.endsWith("ies") ? `${w.slice(0, -3)}y` : /(ss|us|is)$/.test(w) ? w : /(x|ch|sh|ss|z)es$/.test(w) ? w.slice(0, -2) : w.replace(/s$/, "");
};
const REFERS = /(?:[_-]?ids?|I[dD]s?|[_-]?refs?|Refs?)$/;
/** The collection a field seems to name. parent_account_id names accounts by its last word. */
function named(path: string, stems: Map<string, string>): string | null {
  const last = path.split(".").at(-1)!, bare = last === "_id" ? "" : last.replace(REFERS, "");
  if (!bare) return null;
  const words = bare.split(/[_-]|(?<=[a-z\d])(?=[A-Z])/).filter(Boolean);
  for (let i = 0; i < words.length; i++) { const hit = stems.get(stem(words.slice(i).join(""))); if (hit) return hit; }
  return null;
}

/**
 * MongoDB has no foreign keys, so nothing says that orders.customer_id means customers. This finds out:
 * it takes values from the sample and looks for them among the ids of other collections. Only what is
 * found there becomes a relationship. Ids made by MongoDB are unique everywhere, so one hit is proof.
 * Numbers and text aren't, so for those the field's name has to fit too.
 */
async function findReferences(s: MongoSession, seen: Seen[]): Promise<RelationMeta[]> {
  type Candidate = { from: Seen; field: Field; values: Map<string, unknown>; name: string | null; hits: Map<string, number> };
  const targets = seen.filter((t) => t.table.kind === "table" && t.table.rowEstimate !== 0);
  const byName = new Map(targets.map((t) => [t.table.name, t]));
  const stems = new Map(targets.map((t) => [stem(t.table.name), t.table.name]));
  const candidates: Candidate[] = [];
  for (const from of seen) {
    if (isView(from.table.kind) || from.table.kind === "timeseries") continue;
    for (const field of from.fields) {
      if (field.path === "_id" || !field.values.size) continue;
      const name = named(field.path, stems);
      const values = new Map([...field.values].filter(([, v]) => name !== null || typeOf(v) === "objectId").slice(0, LOOKUPS));
      if (values.size) candidates.push({ from, field, values, name, hits: new Map() });
    }
  }
  if (!candidates.length) return [];
  await each(targets, async ({ table }) => {
    const asked = candidates.map((c) => new Map([...c.values].filter(([, v]) => c.name === table.name || typeOf(v) === "objectId")));
    const all = new Map(asked.flatMap((m) => [...m]));
    if (!all.size) return;
    const found = new Set<string>();
    const values = [...all.values()];
    for (let i = 0; i < values.length; i += 2_000) {
      const docs = await optional(s.db().collection<{ _id: unknown }>(table.name).find({ _id: { $in: values.slice(i, i + 2_000) } } as object, { session: s.options.session, projection: { _id: 1 }, maxTimeMS: 5_000 }).toArray(), []);
      for (const d of docs) found.add(`${typeOf(d._id)}:${String(d._id)}`);
    }
    candidates.forEach((c, i) => { const n = [...asked[i].keys()].filter((k) => found.has(k)).length; if (n) c.hits.set(table.name, n); });
  });

  const relations: RelationMeta[] = [];
  for (const { from, field, values, name, hits } of candidates) {
    // Two collections can share their ids, such as users and profiles. Then the name decides.
    const best = [...hits].filter(([target, n]) => target === name || n > 0).sort((a, b) => Number(b[0] === name) - Number(a[0] === name) || b[1] - a[1])[0];
    if (!best) continue;
    const [target, matched] = best, sure = typeOf([...values.values()][0]) === "objectId";
    if (!sure && matched / values.size < 0.5) continue;
    const { table } = from, column: ColumnMeta | undefined = table.columns.find((c) => c.name === field.path);
    if (!column) continue;
    const many = Boolean(column.lists?.length);
    const alone = table.indexes.some((i) => i.unique && !i.predicate?.includes("{") && i.columns.length === 1 && i.columns[0] === field.path);
    relations.push({
      id: `${table.id}:${field.path}`, name: field.path, source: table.id, sourceColumns: [field.path], target: byName.get(target)!.table.id, targetColumns: ["_id"],
      cardinality: many ? "many-to-many" : alone ? "one-to-one" : "one-to-many", optional: column.nullable, onUpdate: "NO ACTION", onDelete: "NO ACTION",
      indexed: table.indexes.some((i) => !i.predicate?.includes("{") && i.columns[0] === field.path), found: { matched, checked: values.size },
    });
  }
  return relations;
}
