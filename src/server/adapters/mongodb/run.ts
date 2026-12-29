import "server-only";
import type { Document } from "mongodb";
import { AppError } from "../../http/errors";
import { classifyCommand, commandName, READ_COMMANDS, WRITE_COMMANDS } from "@/shared/mongo/classify";
import { ShellSyntaxError, type Call, type Command, type Node } from "@/shared/mongo/parse";
import type { MongoSession } from "./executor";
import { toBson, type Doc } from "./values";

/** What a statement answers with: documents, a plan, or only how many were changed. */
export type Answer = { docs?: AsyncIterable<Doc> | Iterable<Doc>; plan?: Doc; affected?: number | null };

const stop = (at: { start: number }, message: string, hint: string | null = null): never => { throw new ShellSyntaxError(message, at.start, hint); };
const say = (names: Iterable<string>) => [...names].join(", ");

/** Reads the arguments of one call, and complains about the first thing that doesn't fit. */
class Args {
  constructor(readonly call: Call, most: number) {
    if (call.args.length > most) stop(call.args[most], most ? `${call.name}() takes ${most === 1 ? "one argument" : `up to ${most} arguments`}.` : `${call.name}() takes no arguments.`);
  }

  private node(i: number, what: string): Node {
    return this.call.args[i] ?? stop(this.call, `${this.call.name}() needs ${what}.`);
  }

  has(i: number) {
    const node = this.call.args[i];
    return node !== undefined && !(node.kind === "literal" && node.value === null);
  }

  object(i: number, what: string): Doc {
    const node = this.node(i, what);
    return node.kind === "object" ? (toBson(node) as Doc) : stop(node, `${this.call.name}() needs ${what} here.`);
  }

  filter(i = 0): Doc {
    return this.has(i) ? this.object(i, "a filter, such as { status: \"paid\" }") : {};
  }

  list(i: number, what: string): unknown[] {
    const node = this.node(i, what);
    return node.kind === "array" ? (toBson(node) as unknown[]) : stop(node, `${this.call.name}() needs ${what} here.`);
  }

  text(i: number, what: string): string {
    const node = this.node(i, what);
    return node.kind === "string" ? node.value : stop(node, `${this.call.name}() needs ${what} here.`);
  }

  whole(i: number): number {
    const node = this.node(i, "a whole number"), n = node.kind === "number" ? Number(node.raw) : NaN;
    return Number.isSafeInteger(n) ? n : stop(node, `${this.call.name}() needs a whole number.`);
  }

  flag(i: number, otherwise = true): boolean {
    const node = this.call.args[i];
    if (!node) return otherwise;
    return node.kind === "literal" && node.value !== null ? node.value : stop(node, `${this.call.name}() needs true or false here.`);
  }

  /** Only options that are known to work are passed on. A misspelt one would otherwise be ignored in silence. */
  options(i: number, known: string[]): Doc {
    if (!this.has(i)) return {};
    const node = this.call.args[i];
    if (node.kind !== "object") return stop(node, `${this.call.name}() needs its options as an object here.`);
    for (const { key, start } of node.entries) if (!known.includes(key)) stop({ start }, `“${key}” isn't an option that works here.`, `These do: ${say(known)}.`);
    return toBson(node) as Doc;
  }
}

/** A time limit of one's own counts when it's shorter than what is left. */
function withLimit(s: MongoSession, options: Doc): Doc {
  const { maxTimeMS, ...rest } = options, own = Number(maxTimeMS ?? 0);
  return { ...rest, session: s.options.session, maxTimeMS: own > 0 ? Math.min(own, s.options.maxTimeMS) : s.options.maxTimeMS };
}

const VERBOSITY = ["queryPlanner", "executionStats", "allPlansExecution"];
/** Whether the statement asks for its plan, and how much of it. */
function explains(command: Command): string | null {
  const call = command.calls.find((c) => c.name === "explain");
  if (!call) return null;
  const node = call.args[0];
  if (!node) return VERBOSITY[0];
  if (node.kind === "literal") return node.value ? VERBOSITY[2] : VERBOSITY[0];
  return node.kind === "string" && VERBOSITY.includes(node.value) ? node.value : stop(node, `explain() takes one of these: ${say(VERBOSITY.map((v) => `"${v}"`))}.`);
}

const HARMLESS = new Set(["toArray", "pretty", "explain"]);
const LOOPS = new Set(["forEach", "map", "next", "hasNext", "tryNext"]);
/** Everything after the main call. */
function chained(command: Command, main: Call, known: Record<string, (args: Call) => void>, tip: string) {
  for (const call of command.calls) {
    if (call === main || HARMLESS.has(call.name)) continue;
    if (LOOPS.has(call.name)) stop(call, `${call.name}() isn't available here.`, "All documents are shown without it.");
    if (!Object.hasOwn(known, call.name)) stop(call, `“${call.name}” can't follow ${main.name}().`, tip);
    known[call.name](call);
  }
}

const FIND_OPTIONS = ["sort", "limit", "skip", "projection", "hint", "collation", "comment", "min", "max", "maxTimeMS", "allowDiskUse", "returnKey", "showRecordId", "let"];

function find(s: MongoSession, collection: string, command: Command, main: Call, cap: number): Promise<Answer> | Answer {
  const one = main.name === "findOne", args = new Args(main, 3), filter = args.filter();
  const projection = args.has(1) ? args.object(1, "the fields to show, such as { name: 1 }") : undefined;
  const spec: Doc = { ...(projection ? { projection } : {}), ...args.options(2, FIND_OPTIONS) };
  let counts = false;
  const take = (key: string, read: (a: Args) => unknown) => (call: Call) => { spec[key] = read(new Args(call, 1)); };
  const doc = (what: string) => (a: Args) => a.object(0, what);
  const count = () => { counts = true; };
  chained(command, main, one ? {} : {
    sort: take("sort", doc("the fields to sort by, such as { total: -1 }")), limit: take("limit", (a) => a.whole(0)), skip: take("skip", (a) => a.whole(0)),
    project: take("projection", doc("the fields to show, such as { name: 1 }")), projection: take("projection", doc("the fields to show, such as { name: 1 }")),
    hint: take("hint", (a) => (a.call.args[0]?.kind === "string" ? a.text(0, "an index") : a.object(0, "the name or the fields of an index"))), collation: take("collation", doc("a collation")),
    min: take("min", doc("the lowest index entry")), max: take("max", doc("the highest index entry")), comment: take("comment", (a) => a.text(0, "text")), maxTimeMS: take("maxTimeMS", (a) => a.whole(0)),
    allowDiskUse: take("allowDiskUse", (a) => a.flag(0)), returnKey: take("returnKey", (a) => a.flag(0)), showRecordId: take("showRecordId", (a) => a.flag(0)), batchSize: () => {},
    count, itcount: count, size: count,
  }, "sort, limit, skip, project, hint, collation and count do.");
  const verbosity = explains(command);
  if (counts) {
    if (verbosity) return stop(main, "A count and a plan can't be asked for together.", "Use countDocuments(...).explain() instead.");
    const { limit, skip, hint, collation } = spec;
    return one_("count", s.db().collection(collection).countDocuments(filter, withLimit(s, Object.fromEntries(Object.entries({ limit, skip, hint, collation }).filter(([, v]) => v)))));
  }
  const asked = Math.abs(Number(spec.limit ?? 0));
  if (verbosity) {
    const { maxTimeMS: _, limit: __, ...rest } = spec, limit = one ? 1 : asked;
    return plan(s, { find: collection, filter, ...rest, ...(limit ? { limit } : {}) }, verbosity);
  }
  const limit = one ? 1 : asked ? Math.min(asked, cap) : cap;
  return { docs: s.db().collection<Doc>(collection).find(filter, { ...withLimit(s, spec), limit }) };
}

const one_ = async (name: string, value: Promise<unknown>): Promise<Answer> => ({ docs: [{ [name]: await value }] });
const plan = async (s: MongoSession, explain: Document, verbosity: string): Promise<Answer> => ({ plan: await s.run({ explain, verbosity }) });

const AGGREGATE_OPTIONS = ["allowDiskUse", "collation", "hint", "comment", "let", "maxTimeMS"];

async function aggregate(s: MongoSession, collection: string | null, command: Command, main: Call, cap: number): Promise<Answer> {
  const listed = main.args[0]?.kind === "array" || !main.args.length;
  // The shell also takes the stages one by one, without the brackets.
  const args = new Args(main, listed ? 2 : main.args.length);
  const pipeline = (listed ? (main.args.length ? args.list(0, "a list of stages") : []) : main.args.map((_, i) => args.object(i, "a stage, such as { $match: { ... } }"))) as Doc[];
  const options = listed ? args.options(1, AGGREGATE_OPTIONS) : {};
  chained(command, main, { batchSize: () => {}, maxTimeMS: (c) => { options.maxTimeMS = new Args(c, 1).whole(0); } }, "Add a stage to the pipeline instead, such as { $sort: ... } or { $limit: ... }.");
  const saves = classifyCommand(command).verb.startsWith("aggregate $"), verbosity = explains(command);
  if (verbosity) return plan(s, { aggregate: collection ?? 1, pipeline, cursor: {}, ...Object.fromEntries(Object.entries(options).filter(([k]) => k !== "maxTimeMS")) }, verbosity);
  const target = collection === null ? s.db() : s.db().collection<Doc>(collection);
  // The server can sort and group with less work when it knows how much is wanted.
  const cursor = target.aggregate<Doc>(saves ? pipeline : [...pipeline, { $limit: cap }], withLimit(s, { allowDiskUse: true, ...options }));
  if (!saves) return { docs: cursor };
  await cursor.toArray();
  return { affected: null };
}

const WRITE_OPTIONS = ["upsert", "arrayFilters", "collation", "hint", "let", "sort"];
const update = (args: Args, i: number) => (args.call.args[i]?.kind === "array" ? args.list(i, "") : args.object(i, "the changes, such as { $set: { status: \"paid\" } }")) as Document;

async function write(s: MongoSession, name: string, call: Call): Promise<Answer> {
  const db = s.db(), collection = db.collection<Doc>(name);
  const changed = (r: { matchedCount: number; modifiedCount: number; upsertedCount: number; upsertedId: unknown }): Answer => {
    const affected = r.modifiedCount + r.upsertedCount;
    return { affected, docs: r.upsertedCount ? [{ added: r.upsertedId }] : Number(r.matchedCount) !== Number(r.modifiedCount) ? [{ matched: r.matchedCount, changed: r.modifiedCount }] : undefined };
  };
  switch (call.name) {
    case "insertOne": {
      const args = new Args(call, 1), { insertedId } = await collection.insertOne(args.object(0, "a document"), s.options);
      return { affected: 1, docs: [{ _id: insertedId }] };
    }
    case "insertMany": {
      const args = new Args(call, 2), docs = args.list(0, "a list of documents") as Doc[];
      if (call.args[0].kind === "array") for (const item of call.args[0].items) if (item.kind !== "object") stop(item, "Each item has to be a document.");
      const { insertedCount } = await collection.insertMany(docs, { ...args.options(1, ["ordered"]), ...s.options });
      return { affected: insertedCount };
    }
    case "updateOne": case "updateMany": {
      const args = new Args(call, 3);
      return changed(await collection[call.name](args.object(0, "a filter"), update(args, 1), { ...args.options(2, WRITE_OPTIONS), ...s.options }));
    }
    case "replaceOne": {
      const args = new Args(call, 3);
      return changed((await collection.replaceOne(args.object(0, "a filter"), args.object(1, "the new document"), { ...args.options(2, WRITE_OPTIONS), ...s.options })) as Parameters<typeof changed>[0]);
    }
    case "deleteOne": case "deleteMany": {
      const args = new Args(call, 2), { deletedCount } = await collection[call.name](args.object(0, "a filter. Write {} for all of them"), { ...args.options(1, ["collation", "hint", "let"]), ...s.options });
      return { affected: deletedCount };
    }
    case "findOneAndUpdate": case "findOneAndReplace": case "findOneAndDelete": {
      const deletes = call.name === "findOneAndDelete", args = new Args(call, deletes ? 2 : 3);
      const { returnNewDocument, ...options } = args.options(deletes ? 1 : 2, ["projection", "sort", "collation", "hint", "let", ...(deletes ? [] : ["upsert", "arrayFilters", "returnDocument", "returnNewDocument"])]);
      const all = { ...options, ...(returnNewDocument === true ? { returnDocument: "after" as const } : {}), ...s.options, includeResultMetadata: true as const };
      const filter = args.object(0, "a filter");
      const result = deletes ? await collection.findOneAndDelete(filter, all) : call.name === "findOneAndUpdate" ? await collection.findOneAndUpdate(filter, update(args, 1), all) : await collection.findOneAndReplace(filter, args.object(1, "the new document"), all);
      return { affected: Number(result?.lastErrorObject?.n ?? (result?.value ? 1 : 0)), docs: result?.value ? [result.value] : [] };
    }
    case "bulkWrite": {
      const args = new Args(call, 2), r = await collection.bulkWrite(args.list(0, "a list of writes") as Parameters<typeof collection.bulkWrite>[0], { ...args.options(1, ["ordered"]), ...s.options });
      return { affected: r.insertedCount + r.modifiedCount + r.deletedCount + r.upsertedCount, docs: [{ inserted: r.insertedCount, matched: r.matchedCount, changed: r.modifiedCount, deleted: r.deletedCount, upserted: r.upsertedCount }] };
    }
    case "createIndex": case "createIndexes": {
      const args = new Args(call, 2), single = call.name === "createIndex";
      const options = args.options(1, ["unique", "sparse", "partialFilterExpression", "expireAfterSeconds", "collation", "hidden", "weights", "default_language", "language_override", "textIndexVersion", "2dsphereIndexVersion", "bits", "min", "max", "wildcardProjection", "background", ...(single ? ["name"] : [])]);
      const keys = (single ? [args.object(0, "the fields to index, such as { email: 1 }")] : args.list(0, "a list of indexes")) as (Doc | Map<string, unknown>)[];
      const indexes = keys.map((key) => ({ name: [...(key instanceof Map ? key : Object.entries(key))].map(([k, v]) => `${k}_${v}`).join("_"), key, ...options }));
      const r = await s.run({ createIndexes: name, indexes });
      // Asking for an index that's there already is fine, and does nothing.
      return Number(r.numIndexesAfter) === Number(r.numIndexesBefore) ? { docs: indexes.map((i) => ({ index: i.name, note: "It was there already." })) } : {};
    }
    case "dropIndex": case "dropIndexes": {
      const args = new Args(call, 1), node = call.args[0];
      const index = !node ? (call.name === "dropIndexes" ? "*" : stop(call, "dropIndex() needs the name of an index.")) : node.kind === "string" ? node.value : node.kind === "array" ? args.list(0, "") : args.object(0, "the name or the fields of an index");
      if (index === "*" && call.name === "dropIndex") stop(node ?? call, "dropIndex() drops one index. Use dropIndexes() for all of them.");
      await s.run({ dropIndexes: name, index });
      return {};
    }
    case "hideIndex": case "unhideIndex": {
      const args = new Args(call, 1), node = call.args[0];
      await s.run({ collMod: name, index: { ...(node?.kind === "string" ? { name: node.value } : { keyPattern: args.object(0, "the name or the fields of an index") }), hidden: call.name === "hideIndex" } });
      return {};
    }
    case "drop": new Args(call, 0); await s.run({ drop: name }); return {};
    case "renameCollection": {
      const args = new Args(call, 2), to = args.text(0, "the new name in quotes");
      await s.run({ renameCollection: `${db.databaseName}.${name}`, to: `${db.databaseName}.${to}`, dropTarget: args.flag(1, false) }, "admin");
      return {};
    }
  }
  return stop(call, `Quarry can't run ${call.name}().`);
}

/** Leaves out what only drivers and the storage engine care about. */
const tidy = ({ ok: _, $clusterTime: __, operationTime: ___, wiredTiger: ____, indexDetails: _____, ...rest }: Doc): Doc => rest;

async function onDatabase(s: MongoSession, command: Command, main: Call, cap: number): Promise<Answer> {
  const db = s.db(), args = (most: number) => new Args(main, most);
  if (main.name !== "aggregate") chained(command, main, {}, "This statement ends here.");
  switch (main.name) {
    case "aggregate": return aggregate(s, null, command, main, cap);
    case "getCollectionNames": { args(0); const all = await db.listCollections({}, { ...s.options, nameOnly: true, authorizedCollections: true }).toArray(); return { docs: all.map((c) => ({ name: c.name, type: c.type })).sort((a, b) => a.name.localeCompare(b.name)) }; }
    case "getCollectionInfos": return { docs: db.listCollections(args(1).filter(), s.options) as unknown as AsyncIterable<Doc> };
    case "listDatabases": { args(0); return { docs: (await s.command({ listDatabases: 1 })).databases }; }
    case "stats": args(1); return { docs: [tidy(await db.command({ dbStats: 1 }, s.options))] };
    case "version": args(0); return { docs: [{ version: (await s.command({ buildInfo: 1 })).version }] };
    case "getName": args(0); return { docs: [{ name: db.databaseName }] };
    case "serverStatus": case "hello": args(0); return { docs: [tidy(await s.run({ [main.name]: 1 }, "admin"))] };
    case "createCollection": {
      const a = args(2), name = a.text(0, "a name in quotes");
      await s.run({ create: name, ...a.options(1, ["validator", "validationLevel", "validationAction", "capped", "size", "max", "timeseries", "expireAfterSeconds", "clusteredIndex", "collation", "viewOn", "pipeline", "changeStreamPreAndPostImages"]) });
      return {};
    }
    case "createView": {
      const a = args(4);
      await s.run({ create: a.text(0, "a name in quotes"), viewOn: a.text(1, "the name of a collection in quotes"), pipeline: main.args[2] ? a.list(2, "a list of stages") : [], ...a.options(3, ["collation"]) });
      return {};
    }
    case "runCommand": case "adminCommand": return command_(s, main);
  }
  return stop(main, `Quarry can't run db.${main.name}().`);
}

/** Settings a driver adds by itself. Taking them from a statement would let it step outside of its session. */
const INTERNAL = new Set(["lsid", "txnNumber", "autocommit", "startTransaction", "readConcern", "writeConcern", "maxTimeMS", "apiVersion"]);
const INSTEAD: Record<string, string> = { find: "db.orders.find({ ... })", aggregate: "db.orders.aggregate([ ... ])", insert: "db.orders.insertOne({ ... })", update: "db.orders.updateOne({ ... }, { ... })", delete: "db.orders.deleteOne({ ... })" };

async function command_(s: MongoSession, main: Call): Promise<Answer> {
  const args = new Args(main, 1), node = main.args[0], name = commandName(node), admin = main.name === "adminCommand";
  if (!name) return stop(main, `${main.name}() needs a command, such as { ping: 1 }.`);
  if (!READ_COMMANDS.has(name) && (admin || !WRITE_COMMANDS.has(name))) return stop(node, `Quarry doesn't run the command ${name}.`, INSTEAD[name] ? `Write it as ${INSTEAD[name]}.` : `These work: ${say(admin ? READ_COMMANDS : [...READ_COMMANDS, ...WRITE_COMMANDS])}.`);
  if (node.kind === "object") for (const { key, start } of node.entries) if (key.startsWith("$") || INTERNAL.has(key)) stop({ start }, `“${key}” can't be set here.`);
  const body = node.kind === "string" ? { [name]: 1 } : args.object(0, "a command");
  const answer = await s.run(body, admin ? "admin" : undefined);
  if (name === "explain") return { plan: answer };
  const cursor = answer.cursor as { firstBatch?: Doc[] } | undefined;
  if (cursor?.firstBatch) return { docs: cursor.firstBatch };
  if (Array.isArray(answer.values)) return { docs: answer.values.map((value) => ({ value })) };
  return { docs: [tidy(answer)] };
}

async function onCollection(s: MongoSession, collection: string, command: Command, main: Call, cap: number): Promise<Answer> {
  if (main.name === "find" || main.name === "findOne") return find(s, collection, command, main, cap);
  if (main.name === "aggregate") return aggregate(s, collection, command, main, cap);
  const target = s.db().collection<Doc>(collection), args = (most: number) => new Args(main, most), verbosity = explains(command);
  if (verbosity && !/^(count|countDocuments|distinct)$/.test(main.name)) return stop(main, `There's no plan for ${main.name}().`, "explain() works with find, findOne, aggregate, countDocuments and distinct.");
  chained(command, main, {}, "This statement ends here.");
  switch (main.name) {
    case "count": case "countDocuments": {
      const a = args(2), filter = a.filter(), options = a.options(1, ["limit", "skip", "hint", "collation", "maxTimeMS"]);
      if (verbosity) return plan(s, { count: collection, query: filter, ...options }, verbosity);
      return one_("count", target.countDocuments(filter, withLimit(s, options)));
    }
    case "estimatedDocumentCount": args(0); return one_("count", target.estimatedDocumentCount(s.options));
    case "distinct": {
      const a = args(3), field = a.text(0, "the name of a field in quotes"), filter = a.filter(1), options = a.options(2, ["collation", "maxTimeMS", "hint"]);
      if (verbosity) return plan(s, { distinct: collection, key: field, query: filter }, verbosity);
      const values = (await target.distinct(field, filter, withLimit(s, options))) as unknown[];
      return { docs: values.map((value) => ({ [field]: value })) };
    }
    case "getIndexes": args(0); return { docs: target.listIndexes(s.options) as unknown as AsyncIterable<Doc> };
    case "stats": args(1); return { docs: [tidy(await s.run({ collStats: collection }))] };
    case "isCapped": args(0); return one_("capped", target.isCapped(s.options));
    case "dataSize": case "storageSize": case "totalIndexSize": case "totalSize": {
      args(0);
      const stats = await s.run({ collStats: collection });
      return { docs: [{ [main.name]: main.name === "dataSize" ? stats.size : stats[main.name] }] };
    }
  }
  return write(s, collection, main);
}

const NO_METHOD: Record<string, string> = {
  insert: "Use insertOne or insertMany.", save: "Use replaceOne with { upsert: true }.", update: "Use updateOne or updateMany.", remove: "Use deleteOne or deleteMany.", ensureIndex: "Use createIndex.",
  mapReduce: "Use aggregate.", group: "Use aggregate with $group.", findAndModify: "Use findOneAndUpdate.", watch: "Quarry shows data as it is now. Run find to see it again.",
};

export function runCommand(s: MongoSession, command: Command, main: Call, known: boolean, cap: number): Promise<Answer> | Answer {
  if (!known) {
    if (command.collection === null && main.name === "dropDatabase") throw new AppError("write_blocked", "Quarry doesn't drop whole databases. Drop the collections one by one instead.");
    return stop(main, `Quarry doesn't run ${command.collection === null ? "db." : ""}${main.name}().`, NO_METHOD[main.name] ?? (command.collection === null ? "To read a collection, write db.name.find({})." : "To read documents, use find or aggregate."));
  }
  return command.collection === null ? onDatabase(s, command, main, cap) : onCollection(s, command.collection, command, main, cap);
}
