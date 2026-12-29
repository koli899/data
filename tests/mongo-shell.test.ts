import { describe, expect, it } from "vitest";
import { completeShell } from "@/features/sql/completion-mongo";
import { addReference, checkDraft, connect, draftSql, importTable, newColumn, newTable, type Draft } from "@/shared/design";
import type { ColumnMeta, DatabaseSnapshot, TableMeta, TypeFamily } from "@/shared/metadata";
import { explainShell } from "@/shared/mongo/classify";
import { parseCommand, parseValue, ShellSyntaxError, type Node } from "@/shared/mongo/parse";
import { shellCollection, shellLookup, toShell } from "@/shared/mongo/print";
import { changesSchema, classify, redactSecrets, splitStatements } from "@/shared/sql";
import { parseConnectionUrl, splitHosts } from "@/shared/connection";

/** The parsed value as plain JSON, with the types JSON lacks written as text. */
const plain = (n: Node): unknown =>
  n.kind === "object" ? Object.fromEntries(n.entries.map((e) => [e.key, plain(e.value)])) : n.kind === "array" ? n.items.map(plain)
    : n.kind === "number" ? Number(n.raw) : n.kind === "regex" ? `/${n.pattern}/${n.flags}` : n.kind === "make" ? `${n.type}(${n.args.map(plain).join()})` : n.value;
const refusal = (text: string): ShellSyntaxError => {
  try { parseCommand(text); } catch (e) { if (e instanceof ShellSyntaxError) return e; throw e; }
  throw new Error(`Expected ${text} to be refused`);
};
const kind = (text: string) => classify(text, "mongo");

describe("reading statements", () => {
  it("reads a collection, its calls and their arguments", () => {
    const c = parseCommand('db.orders.find({ status: "paid", "ship_to.city": \'Porto\', total: { $gt: 1.5e2 } }, { _id: 0 }).sort({ total: -1 }).limit(5);');
    expect([c.collection, c.calls.map((x) => x.name)]).toEqual(["orders", ["find", "sort", "limit"]]);
    expect(plain(c.calls[0].args[0])).toEqual({ status: "paid", "ship_to.city": "Porto", total: { $gt: 150 } });
    expect(plain(c.calls[1].args[0])).toEqual({ total: -1 });
  });

  it("finds collections by every way of naming them", () => {
    for (const text of ['db.getCollection("order-items").find()', "db['order-items'].find()", 'db["order-items"].find()']) expect(parseCommand(text).collection, text).toBe("order-items");
    expect(parseCommand("db.fs.files.find()").collection).toBe("fs.files");
    expect(parseCommand("db.stats()").collection).toBeNull();
  });

  it("reads values the way the shell does", () => {
    const text = `{ a: [1, -2.5, 0x1f, 1_000,], b: { 'c d': true, e: null }, id: ObjectId("65a4a4a07e1d3a0b57000001"), at: new Date("2026-01-01"), big: NumberLong("9007199254740993"), r: /a\\/b/i, /* why */ t: \`x\`, // so
      last: "\\u00e9\\n\\"", }`;
    expect(plain(parseValue(text))).toEqual({
      a: [1, -2.5, 31, 1000], b: { "c d": true, e: null }, id: "objectId(65a4a4a07e1d3a0b57000001)", at: "date(2026-01-01)", big: "long(9007199254740993)", r: "/a\\/b/i", t: "x", last: 'é\n"',
    });
  });

  it("works out plain sums, which dates are often written with", () => {
    expect(plain(parseValue("{ a: 7 * 24 * 60 - 80, b: (1 + 2) * 3 }"))).toEqual({ a: 10_000, b: 9 });
  });

  it("refuses code instead of running it", () => {
    for (const text of [
      "db.orders.find({ n: process.env })", "db.orders.find({ n: (() => 1)() })", "db.orders.find({ n: require('fs') })", "db.orders.find({ ...x })",
      "db.orders.find({ [x]: 1 })", "db.orders.find({ n: `${x}` })", "var x = 1", "for (;;) {}", "db.orders.find().forEach(function (d) { print(d) })", "load('x.js')", "db.orders.find({ a: 1 } }", "db.orders.find(", "db", "",
    ]) expect(() => parseCommand(text), text).toThrow(ShellSyntaxError);
  });

  it("points at the place that's wrong", () => {
    const text = "db.orders.find({ total: { $gt: 5 }";
    expect(refusal(text).position).toBeGreaterThan(text.length - 2);
    expect(refusal("db.orders.find({ total: undefinedThing })").position).toBe(24);
    expect(refusal("SELECT * FROM orders").message + refusal("SELECT * FROM orders").hint).toMatch(/SQL|db\./);
  });

  it("doesn't let a crafted name reach an object's own machinery", () => {
    const value = parseValue('{ "__proto__": { admin: true }, constructor: 1 }');
    expect(value.kind === "object" && value.entries.map((e) => e.key)).toEqual(["__proto__", "constructor"]);
    expect(({} as { admin?: boolean }).admin).toBeUndefined();
  });

  it("stops at values nested too deep to be meant", () => {
    expect(() => parseValue("[".repeat(100_000))).toThrow(ShellSyntaxError);
  });

  it("splits a script without being fooled by strings, patterns and comments", () => {
    const text = 'db.a.find({ x: "a;b" }); // one; two\ndb.b.find({ y: /;/ })\n\ndb.c.find({\n  z: 1,\n})\n  .limit(1); /* ; */ show collections';
    expect(splitStatements(text, "mongo").map((s) => s.text.replace(/\s+/g, " "))).toEqual([
      'db.a.find({ x: "a;b" })', expect.stringContaining("db.b.find({ y: /;/ })"), "db.c.find({ z: 1, }) .limit(1)", expect.stringContaining("show collections"),
    ]);
  });
});

describe("telling reads from writes", () => {
  it("lets reads through", () => {
    for (const text of ["db.a.find()", "db.a.findOne({})", "db.a.aggregate([{ $match: {} }])", "db.a.countDocuments()", "db.a.distinct('x')", "db.a.getIndexes()", "db.stats()", "show dbs", "db.runCommand({ ping: 1 })", "db.a.find().explain()", "db.a.explain().aggregate([])"]) expect(kind(text).readOnly, text).toBe(true);
  });

  it("counts everything else as a write, wherever it hides", () => {
    for (const text of [
      "db.a.insertOne({})", "db.a.updateMany({}, {})", "db.a.deleteOne({})", "db.a.findOneAndDelete({})", "db.a.bulkWrite([])", "db.a.drop()", "db.a.createIndex({ x: 1 })", "db.createCollection('x')", "db.dropDatabase()",
      "db.a.aggregate([{ $out: 'b' }])", "db.a.aggregate([{ $merge: { into: 'b' } }])", "db.a.aggregate([{ $facet: { x: [{ $out: 'b' }] } }])", "db.a.aggregate([{ $lookup: { from: 'b', pipeline: [{ $merge: 'c' }], as: 'x' } }])", "db.aggregate([{ $documents: [] }, { $out: 'b' }])",
      "db.runCommand({ drop: 'a' })", "db.runCommand({ delete: 'a', deletes: [] })", "db.runCommand({ shutdown: 1 })", "db.runCommand({ aggregate: 'a', pipeline: [{ $out: 'b' }] })", "db.runCommand({ explain: { aggregate: 'a', pipeline: [{ $out: 'b' }] } })", "db.adminCommand({ setParameter: 1 })", "db.a.explain().aggregate([{ $out: 'b' }])", "db.a.unheardOf()", "db.a.mapReduce()",
      // Escapes spell the same names.
      'db.a.aggregate([{ "\\u0024out": "b" }])', 'db.runCommand({ "dr\\u006fp": "a" })',
    ]) expect(kind(text).readOnly, text).toBe(false);
  });

  it("warns about what can't be taken back", () => {
    for (const text of ["db.a.drop()", "db.a.deleteMany({})", "db.a.deleteMany()", "db.a.updateMany({}, { $set: { x: 1 } })", "db.a.dropIndexes()", "db.a.aggregate([{ $out: 'b' }])", "db.a.renameCollection('b', true)", "db.runCommand({ drop: 'a' })"]) expect(kind(text).destructive, text).toBe(true);
    for (const text of ["db.a.deleteMany({ x: 1 })", "db.a.insertOne({})", "db.a.renameCollection('b')", "db.a.find()"]) expect(kind(text).destructive, text).toBe(false);
  });

  it("knows when the structure has to be read again", () => {
    for (const text of ["db.createCollection('x')", "db.a.drop()", "db.a.createIndex({ x: 1 })", "db.a.insertOne({ x: 1 })", "db.runCommand({ collMod: 'a' })"]) expect(changesSchema(kind(text).verb, "mongo"), text).toBe(true);
    expect(changesSchema(kind("db.a.find()").verb, "mongo")).toBe(false);
  });

  it("asks for a plan without changing the statement", () => {
    expect(explainShell("db.a.find({ x: 1 }).sort({ y: 1 }); // note")).toBe("db.a.find({ x: 1 }).sort({ y: 1 }).explain()");
    expect(explainShell("db.a.aggregate([])")).toBe("db.a.aggregate([]).explain()");
    expect(explainShell("db.a.countDocuments({ x: 1 })")).toBe("db.a.explain().countDocuments({ x: 1 })");
    expect(explainShell("db.a.find().explain('executionStats')")).toBe("db.a.find().explain('executionStats')");
  });

  it("keeps passwords out of the history", () => {
    const masked = redactSecrets('db.runCommand({ createUser: "bob", pwd: "hunter2", roles: [] }); db.a.find({ url: "mongodb+srv://bob:hunter2@c.example.net/x" })');
    expect(masked).not.toContain("hunter2");
    expect(masked).toContain("bob");
  });
});

describe("writing statements", () => {
  it("prints what the reader reads back as the same thing", () => {
    for (const value of [{ a: 1, "b c": ["x\"y\n", null, true], $gt: { "0": -1.5 } }, [], {}, { deep: { list: [{ a: 1 }, { a: 2 }], text: "é ; // no comment" } }]) expect(plain(parseValue(toShell(value)))).toEqual(value);
    expect(plain(parseValue(toShell({ __proto__: undefined, ["__proto__x"]: 1 })))).toEqual({ __proto__x: 1 });
  });

  it("reaches collections that a dot can't", () => {
    expect(["orders", "fs.files", "order-items", "stats", "2024", 'a"b'].map(shellCollection)).toEqual(["db.orders", "db.fs.files", 'db.getCollection("order-items")', 'db.getCollection("stats")', 'db.getCollection("2024")', 'db.getCollection("a\\"b")']);
    for (const name of ["orders", "fs.files", "order-items", "stats", "2024", 'a"b', "constructor", "ünïcode", "a.stats"]) expect(parseCommand(`${shellCollection(name)}.find()`).collection, name).toBe(name);
  });

  it("puts two collections together under a name that's still free", () => {
    const text = shellLookup("orders", "account_id", "accounts", "_id", ["_id", "accounts"]);
    expect(classify(text, "mongo").readOnly).toBe(true);
    expect(plain(parseCommand(text).calls[0].args[0])).toEqual([{ $lookup: { from: "accounts", localField: "account_id", foreignField: "_id", as: "accounts_found" } }, { $limit: 100 }]);
  });
});

const field = (name: string, type = "string", family: TypeFamily = "text", over: Partial<ColumnMeta> = {}): ColumnMeta => ({ name, position: 1, type, family, nullable: false, default: null, generated: null, identity: false, enumValues: null, comment: null, ...over });
const collection = (name: string, columns: ColumnMeta[], over: Partial<TableMeta> = {}): TableMeta => ({ id: `shop.${name}`, schema: "shop", name, kind: "table", comment: null, rowEstimate: 1, sizeBytes: 1, indexBytes: 1, partitions: 0, columns, primaryKey: ["_id"], indexes: [], constraints: [], junction: false, ...over });
const snapshot: DatabaseSnapshot = {
  engine: "mongodb", version: "7.0.1", database: "shop", user: "u", sizeBytes: 1, isReplica: false, capturedAt: "", siblings: [], dependencies: [], schemas: [{ name: "shop", comment: null }],
  tables: [
    collection("orders", [field("_id", "objectId", "uuid"), field("status", "string", "enum", { enumValues: ["paid", "sent"] }), field("items", "object[]", "array", { lists: ["items"] }), field("items.product_id", "objectId", "uuid", { nested: true, lists: ["items"] }), field("total", "decimal", "number")]),
    collection("products", [field("_id", "objectId", "uuid"), field("name"), field("price", "decimal", "number")]),
    collection("order-items", [field("_id", "objectId", "uuid")]),
  ],
  relations: [],
};

describe("completion", () => {
  const at = (text: string) => completeShell(snapshot, text.replace("|", ""), text.indexOf("|"));
  const labels = (text: string) => at(text).items.map((s) => s.label);
  it("offers collections, then their methods", () => {
    expect(labels("db.|")).toEqual(expect.arrayContaining(["orders", "products", "order-items"]));
    expect(labels("db.orders.|")).toEqual(expect.arrayContaining(["find", "aggregate"]));
    expect(at("db.ord|").items.find((s) => s.label === "order-items")?.insert).toContain("getCollection");
  });
  it("offers the fields and operators of a filter", () => {
    expect(labels("db.orders.find({ | })")).toEqual(expect.arrayContaining(["status", "total", "items.product_id"]));
    expect(labels("db.orders.find({ | })")).not.toContain("price");
    expect(labels("db.orders.find({ total: { $| } })")).toEqual(expect.arrayContaining(["$gt", "$in"]));
  });
  it("offers the values a field is limited to", () => expect(labels('db.orders.find({ status: "|" })')).toEqual(expect.arrayContaining(["paid", "sent"])));
  it("offers stages, and fields behind a $", () => {
    expect(labels("db.orders.aggregate([{ $| }])")).toEqual(expect.arrayContaining(["$match", "$group", "$lookup"]));
    expect(labels('db.orders.aggregate([{ $group: { _id: "$|" } }])').join()).toContain("status");
  });
  it("stays quiet inside a comment and works in the statement under the cursor", () => {
    expect(labels("db.orders.find() // |")).toEqual([]);
    expect(labels("db.orders.find({}); db.products.find({ | })")).toContain("price");
  });
});

describe("schema designer", () => {
  const spot = { x: 0, y: 0 };
  const fresh = (draft: Draft, name: string) => ({ ...newTable(draft, "shop", spot, "mongo"), name });
  const [orders, products] = snapshot.tables;

  it("writes validators and indexes, and leaves _id to the server", () => {
    let draft: Draft = { tables: [importTable(orders, spot), importTable(products, spot)], relations: [] };
    const review = fresh(draft, "reviews");
    review.columns.push(newColumn({ name: "stars", type: "int", nullable: false }), newColumn({ name: "author.name", type: "string" }), newColumn({ name: "photos", type: "string[]" }), newColumn({ name: "code", type: "string", unique: true }));
    draft.tables.push(review);
    draft = addReference(draft, review.id, products.id);
    expect(checkDraft(draft, snapshot)).toEqual([]);
    const [create, ...indexes] = splitStatements(draftSql(draft, snapshot), "mongo").map((s) => parseCommand(s.text));
    expect(create.calls[0].name).toBe("createCollection");
    expect(create.calls[0].args.map(plain)).toEqual(["reviews", { validator: { $jsonSchema: { bsonType: "object", required: ["created_at", "stars", "product_id"], properties: {
      created_at: { bsonType: "date" }, stars: { bsonType: "int" }, photos: { bsonType: "array", items: { bsonType: "string" } }, code: { bsonType: "string" }, product_id: { bsonType: "objectId" }, author: { bsonType: "object", properties: { name: { bsonType: "string" } } },
    } } } }]);
    expect(indexes.map((c) => [c.collection, c.calls[0].name, ...c.calls[0].args.map(plain)])).toEqual([["reviews", "createIndex", { code: 1 }, { unique: true, sparse: true }], ["reviews", "createIndex", { product_id: 1 }]]);
  });

  it("requires an object when something in it is required", () => {
    const table = fresh({ tables: [], relations: [] }, "visits");
    table.columns = [table.columns[0], ...[["place.zip", true], ["place.city", false], ["who", true], ["who.name", false]].map(([name, nullable]) => newColumn({ name: String(name), nullable: Boolean(nullable), type: name === "who" ? "object" : "string" }))];
    const [, options] = parseCommand(draftSql({ tables: [table], relations: [] }, snapshot)).calls[0].args.map(plain) as [string, { validator: { $jsonSchema: { required: string[]; properties: Record<string, { required?: string[] }> } } }];
    const { required, properties } = options.validator.$jsonSchema;
    // "who" has a line of its own, which says it's optional.
    expect([required, properties.place.required, properties.who.required]).toEqual([["place"], ["city"], ["name"]]);
  });

  it("adds to the rules a collection already has", () => {
    const strict = collection("orders", orders.columns, { constraints: [{ name: "validator", type: "check", columns: [], definition: '{ $jsonSchema: { bsonType: "object", required: ["status"], properties: { status: { enum: ["paid"] }, total: { minimum: NumberDecimal("0.10") } } } }' }] });
    const live = { ...snapshot, tables: [strict, products] };
    const table = importTable(strict, spot);
    table.columns.push(newColumn({ name: "note", type: "string", nullable: false }));
    const text = draftSql({ tables: [table], relations: [] }, live);
    expect(text).toContain('NumberDecimal("0.10")');
    expect(plain(parseCommand(text).calls[0].args[0])).toEqual({ collMod: "orders", validationLevel: "moderate", validator: { $jsonSchema: { bsonType: "object", required: ["status", "note"], properties: { status: { enum: ["paid"] }, total: { minimum: "decimal(0.10)" }, note: { bsonType: "string" } } } } });
  });

  it("points a list at another collection", () => {
    const table = fresh({ tables: [], relations: [] }, "baskets"), target = importTable(products, spot);
    const list = newColumn({ name: "product_ids", type: "string[]" });
    table.columns.push(list);
    const draft = connect({ tables: [table, target], relations: [] }, { table: table.id, column: list.id }, { table: target.id, column: target.columns[0].id }, "mongo");
    expect(draft.tables[0].columns.at(-1)?.type).toBe("objectId[]");
    expect(checkDraft(draft, snapshot)).toEqual([]);
  });

  it("explains what's wrong before anything is written", () => {
    const table = fresh({ tables: [], relations: [] }, "orders");
    table.columns.push(newColumn({ name: "x", type: "varchar(20)" }), newColumn({ name: "x", type: "string" }), newColumn({ name: "a..b", type: "string" }), newColumn({ name: "$set", type: "string" }), newColumn({ name: "", type: "string" }));
    const text = checkDraft({ tables: [table, fresh({ tables: [], relations: [] }, "system.users")], relations: [] }, snapshot).map((p) => p.text).join("\n");
    for (const part of ["orders already exists", "two fields named x", "needs a type that MongoDB knows", "a..b can't be the name", "$set can't be the name", "without a name", "system.users can't be the name"]) expect(text).toContain(part);
    expect(text).not.toMatch(/\b(table|column|row)s?\b/);
  });
});

describe("addresses", () => {
  it("reads both kinds of URL", () => {
    expect(parseConnectionUrl("mongodb://bob:p%40ss@db.example.com:27018/shop?authSource=admin&tls=true")).toMatchObject({ engine: "mongodb", host: "db.example.com", port: 27018, database: "shop", username: "bob", password: "p@ss", authSource: "admin", sslMode: "verify-full" });
    expect(parseConnectionUrl("mongodb+srv://bob:pw@cluster0.abcde.mongodb.net/?retryWrites=true&w=majority")).toMatchObject({ host: "cluster0.abcde.mongodb.net", port: 0, database: "", sslMode: "verify-full", provider: "MongoDB Atlas" });
    expect(parseConnectionUrl("mongodb://a.example.com:27017,b.example.com:27018/shop?replicaSet=rs0")).toMatchObject({ host: "a.example.com,b.example.com:27018", port: 27017, username: "", password: "" });
    expect(parseConnectionUrl("mongodb://localhost")).toMatchObject({ host: "localhost", port: 27017, database: "", sslMode: null });
  });
  it("takes several servers, and nothing that isn't one", () => {
    expect(splitHosts("a.example.com, 10.0.0.1:27018,[::1]:27019,::1", 27017)).toEqual([{ host: "a.example.com", port: 27017 }, { host: "10.0.0.1", port: 27018 }, { host: "::1", port: 27019 }, { host: "::1", port: 27017 }]);
    for (const bad of ["", "a b", "a/b", "a:99999", "user@host", "a?x=1"]) expect(splitHosts(bad, 27017), bad).toBeNull();
  });
});
