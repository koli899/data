import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import tls from "node:tls";
import { MongoClient } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMongoAdapter } from "@/server/adapters/mongodb";
import type { ConnectionSecrets, DatabaseAdapter } from "@/server/adapters/types";
import { browseRequest } from "@/shared/browse";
import { addReference, checkDraft, draftSql, importTable, newColumn, newTable, type Draft } from "@/shared/design";
import type { DatabaseSnapshot } from "@/shared/metadata";
import { queryRequest } from "@/shared/query";
import { splitStatements } from "@/shared/sql";

const port = Number(process.env.MONGODB_TEST_PORT ?? 57017);
const never = new AbortController().signal;
const ask = (sql: string, extra = {}) => queryRequest.parse({ runId: crypto.randomUUID(), sql, ...extra });
const open: DatabaseAdapter[] = [];
const connect = async (over: Partial<ConnectionSecrets> = {}) => {
  const a = await createMongoAdapter({ host: "127.0.0.1", port, database: "tidewater", username: "quarry_reader", password: "reader-password", sslMode: "prefer", sslCa: null, ...over });
  open.push(a);
  return a;
};
const probe = async (over: Partial<ConnectionSecrets> = {}) => (await connect(over)).probe();

// Everything here happens in a database of its own, which is gone afterwards.
const scratch = `quarry_test_${Date.now().toString(36)}`;
const root = new MongoClient(`mongodb://quarry_admin:admin-password@127.0.0.1:${port}/?authSource=admin&directConnection=true`);
let adapter: DatabaseAdapter;
const run = (text: string, extra = {}) => adapter.execute(ask(text, extra), never);
const write = (text: string, extra = {}) => run(text, { mode: "write", confirmed: true, ...extra });
const left = (name: string, filter = {}) => root.db(scratch).collection(name).countDocuments(filter);

beforeAll(async () => {
  await root.db(scratch).command({ createUser: "scratch_user", pwd: "scratch-password", roles: ["readWrite", "dbAdmin"] });
  await root.db(scratch).collection("items").insertMany(Array.from({ length: 50 }, (_, n) => ({ n })));
  adapter = await connect({ database: scratch, username: "scratch_user", password: "scratch-password" });
}, 60_000);
afterAll(async () => {
  await Promise.all(open.map((a) => a.close()));
  await root.db(scratch).command({ dropAllUsersFromDatabase: 1 }).catch(() => {});
  await root.db(scratch).dropDatabase().catch(() => {});
  await root.close();
});

describe("signing in", () => {
  it("finds a user that's kept in the database itself", async () => {
    expect(await adapter.probe()).toMatchObject({ state: "connected", canWrite: true, authSource: scratch });
    expect(await probe({ authSource: "admin" })).toMatchObject({ state: "connected", canWrite: false });
    expect(await probe({ database: scratch, username: "scratch_user", password: "scratch-password", authSource: "admin" })).toMatchObject({ state: "auth_failed" });
  });

  it("doesn't call a server connected that only answers people it knows", async () => {
    for (const database of ["tidewater", ""]) expect(await probe({ username: "", password: "", database })).toMatchObject({ state: "auth_failed", message: expect.stringContaining("asks for a username") });
    await expect((await connect({ username: "", password: "" })).introspect()).rejects.toMatchObject({ extra: { state: "auth_failed" } });
  });

  it("says what's wrong without repeating what was typed", async () => {
    const answers = await Promise.all([
      probe({ password: "wrong-password" }), probe({ username: "nobody" }), probe({ username: "", password: "" }), probe({ port: 1 }), probe({ host: "no-such-host.invalid" }), probe({ host: "cluster0.abcde.example.invalid", port: 0 }), probe({ host: "localhost", port: 0 }),
    ]);
    expect(answers.map((a) => a.state)).toEqual(["auth_failed", "auth_failed", "auth_failed", "refused", "host_not_found", "host_not_found", "host_not_found"]);
    for (const a of answers) expect(JSON.stringify(a)).not.toMatch(/wrong-password|reader-password|nobody|quarry_reader/);
  });

  it("lists the databases when none, or a wrong one, was chosen", async () => {
    expect(await probe({ database: "" })).toMatchObject({ state: "database_missing", databases: ["tidewater"], message: expect.stringContaining("Choose") });
    expect(await probe({ database: "Tidewater" })).toMatchObject({ state: "database_missing", message: expect.stringContaining("Capitals matter") });
    expect(await probe({ database: "nope" })).toMatchObject({ state: "database_missing", databases: ["tidewater"] });
  });

  it("never dials addresses that are off limits", async () => {
    for (const host of ["169.254.169.254", "fd00:ec2::254"]) expect((await probe({ host })).state, host).toBe("blocked");
    // One bad address among several doesn't hide behind a good one.
    const mixed = await connect({ host: "127.0.0.1,169.254.169.254" });
    expect((await mixed.probe()).state).toBe("connected");
  });
});

describe("encryption", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "quarry-mongo-"));
  const at = (name: string) => path.join(folder, name);
  let secure: tls.Server, securePort: number, ca: string;
  const sockets = new Set<net.Socket>();
  // A server that only takes encrypted connections and hands them on to the sample server.
  beforeAll(async () => {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", at("key.pem"), "-out", at("cert.pem")], { stdio: "ignore" });
    ca = readFileSync(at("cert.pem"), "utf8");
    secure = tls.createServer({ key: readFileSync(at("key.pem")), cert: ca }, (socket) => {
      const on = net.connect(port, "127.0.0.1");
      for (const s of [socket, on]) { sockets.add(s); s.on("error", () => { socket.destroy(); on.destroy(); }); s.on("close", () => sockets.delete(s)); }
      socket.pipe(on).pipe(socket);
    });
    secure.on("tlsClientError", () => {});
    await new Promise<void>((done) => secure.listen(0, "127.0.0.1", done));
    securePort = (secure.address() as net.AddressInfo).port;
  });
  afterAll(async () => { for (const s of sockets) s.destroy(); await new Promise((done) => secure.close(done)); rmSync(folder, { recursive: true }); });

  it("is used when it's offered, and never given up when it was asked for", async () => {
    expect(await probe({ sslMode: "prefer" })).toMatchObject({ state: "connected", encrypted: false });
    expect(await probe({ sslMode: "require" })).toMatchObject({ state: "ssl_error" });
    expect(await probe({ port: securePort, host: "localhost", sslMode: "prefer" })).toMatchObject({ state: "connected", encrypted: true });
    expect(await probe({ port: securePort, host: "localhost", sslMode: "require" })).toMatchObject({ state: "connected", encrypted: true });
    expect(await probe({ port: securePort, host: "localhost", sslMode: "disable" })).toMatchObject({ state: "ssl_error" });
  });

  it("checks who is at the other end", async () => {
    expect(await probe({ port: securePort, host: "localhost", sslMode: "verify-full" })).toMatchObject({ state: "ssl_error" });
    expect(await probe({ port: securePort, host: "localhost", sslMode: "verify-full", sslCa: ca })).toMatchObject({ state: "connected", encrypted: true });
    // The certificate is for localhost, not for this address.
    expect(await probe({ port: securePort, host: "127.0.0.1", sslMode: "verify-full", sslCa: ca })).toMatchObject({ state: "ssl_error" });
  });
});

describe("reading only", () => {
  it("refuses every way of changing something, even for a user who may", async () => {
    for (const text of [
      "db.items.insertOne({ n: 1 })", "db.items.insertMany([{ n: 1 }])", "db.items.updateOne({ n: 1 }, { $set: { n: 0 } })", "db.items.updateMany({}, { $set: { n: 0 } })", "db.items.replaceOne({ n: 1 }, {})", "db.items.deleteOne({})", "db.items.deleteMany({})",
      "db.items.findOneAndUpdate({}, { $set: { n: 0 } })", "db.items.findOneAndDelete({})", "db.items.bulkWrite([{ deleteMany: { filter: {} } }])", "db.items.drop()", "db.items.renameCollection('gone')", "db.items.createIndex({ n: 1 })", "db.items.dropIndexes()",
      "db.items.aggregate([{ $out: 'copy' }])", "db.items.aggregate([{ $merge: { into: 'copy' } }])", "db.items.aggregate([{ \"\\u0024out\": 'copy' }])", "db.aggregate([{ $documents: [{ a: 1 }] }, { $out: 'copy' }])", "db.createCollection('copy')", "db.createView('copy', 'items', [])", "db.dropDatabase()",
      "db.runCommand({ drop: 'items' })", "db.runCommand({ collMod: 'items', validator: {} })",
    ]) await expect(run(text), text).rejects.toMatchObject({ code: "write_blocked" });
    for (const text of ["db.runCommand({ delete: 'items', deletes: [{ q: {}, limit: 0 }] })", "db.runCommand({ eval: 'db.items.drop()' })", "db.adminCommand({ shutdown: 1 })", "db.runCommand('dropDatabase')", "db.items.mapReduce(1, 2, { out: 'copy' })", "db.items.find(); db.items.drop()", "db.runCommand({ ping: 1, $db: 'admin' })"]) await expect(run(text), text).rejects.toMatchObject({ code: "query" });
    // An explanation of a change changes nothing.
    await run("db.runCommand({ explain: { delete: 'items', deletes: [{ q: {}, limit: 0 }] }, verbosity: 'executionStats' })").catch(() => {});
    expect(await left("items")).toBe(50);
    expect((await root.db(scratch).listCollections().toArray()).map((c) => c.name)).toEqual(["items"]);
  });

  it("leaves the last word to the server", async () => {
    const reader = await connect();
    await expect(reader.execute(ask("db.orders.deleteOne({ number: 10001 })", { mode: "write", confirmed: true }), never)).rejects.toMatchObject({ code: "query", message: expect.stringContaining("Permission denied") });
    const { code } = await reader.execute(ask("db.runCommand({ collMod: 'orders', validationLevel: 'off' })", { mode: "write", confirmed: true }), never).catch((e) => e);
    expect(code).toBe("query");
    await expect(reader.execute(ask("db.runCommand({ serverStatus: 1 })"), never)).rejects.toMatchObject({ message: expect.stringContaining("Permission denied") });
  });
});

describe("limits", () => {
  const ENDLESS = "{ $match: { $expr: { $function: { body: 'function() { while (true) {} }', args: [], lang: 'js' } } } }";
  const working = async () => (await root.db("admin").aggregate([{ $currentOp: { allUsers: true } }, { $match: { ns: `${scratch}.items`, active: true } }]).toArray()).length;
  const quiet = async () => { for (let i = 0; i < 50 && (await working()); i++) await new Promise((r) => setTimeout(r, 100)); return working(); };

  it("stops a query at its time limit, on the server too", async () => {
    const started = Date.now();
    await expect(run(`db.items.aggregate([${ENDLESS}])`, { timeoutMs: 1000 })).rejects.toMatchObject({ code: "timeout" });
    expect(Date.now() - started).toBeLessThan(4000);
    expect(await quiet()).toBe(0);
  });

  it("stops a query when it's cancelled, on the server too", async () => {
    const stop = new AbortController(), started = Date.now();
    const running = adapter.execute(ask(`db.items.aggregate([${ENDLESS}])`, { timeoutMs: 30_000 }), stop.signal);
    setTimeout(() => stop.abort(), 400);
    await expect(running).rejects.toMatchObject({ code: "cancelled" });
    expect(Date.now() - started).toBeLessThan(4000);
    expect(await quiet()).toBe(0);
    expect((await run("db.items.countDocuments()")).rows).toEqual([["50"]]);
  });

  it("runs only a few queries at once, and the rest wait their turn", async () => {
    let most = 0;
    const slow = "db.items.aggregate([{ $limit: 1 }, { $project: { x: { $function: { body: 'function() { sleep(250); return 1 }', args: [], lang: 'js' } } } }])";
    const watching = setInterval(() => void working().then((n) => { most = Math.max(most, n); }), 60);
    const all = await Promise.all(Array.from({ length: 8 }, () => run(slow)));
    clearInterval(watching);
    expect(all.every((r) => r.rows.length === 1)).toBe(true);
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(4);
  });
});

describe("writing", () => {
  it("reports what changed", async () => {
    expect(await write("db.notes.insertMany([{ _id: 1, t: 'a' }, { _id: 2, t: 'b' }, { _id: 3, t: 'c' }])")).toMatchObject({ affected: 3, command: "insertMany" });
    expect(await write("db.notes.insertOne({ t: 'd', at: new Date('2026-01-01'), n: NumberLong('9007199254740993') })")).toMatchObject({ affected: 1, rows: [[expect.stringMatching(/^[\da-f]{24}$/)]] });
    expect(await write("db.notes.updateMany({ _id: { $lt: 3 } }, { $set: { seen: true } })")).toMatchObject({ affected: 2 });
    expect(await write("db.notes.updateOne({ _id: 9 }, { $set: { t: 'new' } }, { upsert: true })")).toMatchObject({ affected: 1, rows: [["9"]] });
    expect(await write("db.notes.findOneAndUpdate({ _id: 1 }, { $set: { t: 'z' } }, { returnDocument: 'after' })")).toMatchObject({ affected: 1, rows: [expect.arrayContaining(["z"])] });
    expect(await write("db.notes.deleteOne({ _id: 3 })")).toMatchObject({ affected: 1 });
    expect(await write("db.notes.aggregate([{ $match: { seen: true } }, { $out: 'seen_notes' }])")).toMatchObject({ affected: null });
    expect([await left("notes"), await left("seen_notes")]).toEqual([4, 2]);
    expect((await run("db.notes.find({ n: NumberLong('9007199254740993') }, { n: 1, _id: 0 })")).rows).toEqual([["9007199254740993"]]);
    expect(await write("db.notes.renameCollection('kept_notes')")).toMatchObject({ rows: [] });
    expect(await write("db.kept_notes.createIndex({ t: 1 }, { unique: true })")).toMatchObject({ rows: [] });
    await expect(write("db.kept_notes.insertOne({ t: 'z' })")).rejects.toMatchObject({ code: "query", message: expect.stringContaining("only once") });
    await write("db.kept_notes.drop()");
    await write("db.seen_notes.drop()");
    expect((await adapter.introspect()).tables.map((t) => t.name)).toEqual(["items"]);
  });

  it("refuses whole databases and changes to the server", async () => {
    for (const text of ["db.dropDatabase()", "db.runCommand({ dropDatabase: 1 })", "db.runCommand({ createUser: 'x', pwd: 'y', roles: ['root'] })", "db.adminCommand({ setParameter: 1, x: 1 })", "db.adminCommand({ drop: 'items' })", "db.runCommand({ drop: 'items', lsid: {} })"]) await expect(write(text), text).rejects.toMatchObject({ code: expect.stringMatching(/^(write_blocked|query)$/) });
    expect(await left("items")).toBe(50);
  });

  it("says that what was done stays done when it's stopped halfway", async () => {
    await expect(write("db.items.updateMany({ $expr: { $function: { body: 'function(n) { if (n > 20) sleep(2000); return true }', args: ['$n'], lang: 'js' } } }, { $set: { touched: true } })", { timeoutMs: 1500 })).rejects.toMatchObject({ code: "timeout", message: expect.stringContaining("stay changed") });
  });

  it("names the rule that a document breaks", async () => {
    await write("db.createCollection('strict', { validator: { $jsonSchema: { bsonType: 'object', required: ['name'], properties: { age: { bsonType: 'int', minimum: 18 } } } } })");
    await expect(write("db.strict.insertOne({ age: 3 })")).rejects.toMatchObject({ code: "query", extra: { sql: { detail: expect.stringMatching(/name is missing/) } } });
    await write("db.strict.drop()");
  });
});

describe("designer", () => {
  it("writes a script that the server accepts and then enforces", async () => {
    await write("db.createCollection('customers', { validator: { $jsonSchema: { bsonType: 'object', required: ['name'], properties: { name: { bsonType: 'string' }, credit: { bsonType: 'decimal', minimum: NumberDecimal('0.10') } } } } })");
    await write("db.customers.insertOne({ name: 'Kelp & Sons' })");
    const snap: DatabaseSnapshot = await adapter.introspect(), spot = { x: 0, y: 0 };
    const customers = importTable(snap.tables.find((t) => t.name === "customers")!, spot);
    customers.columns.push(newColumn({ name: "vat number", type: "string", nullable: false }));
    let draft: Draft = { tables: [customers], relations: [] };
    const visits = { ...newTable(draft, scratch, spot, "mongo"), name: "shop-visits" };
    visits.columns.push(newColumn({ name: "place.city", type: "string", nullable: false }), newColumn({ name: "bought", type: "string[]" }), newColumn({ name: "code", type: "string", unique: true }));
    draft.tables.push(visits);
    draft = addReference(draft, visits.id, customers.id);
    expect(checkDraft(draft, snap)).toEqual([]);
    for (const s of splitStatements(draftSql(draft, snap), "mongo")) await write(s.text);

    const after = await adapter.introspect(), made = after.tables.find((t) => t.name === "shop-visits")!, kept = after.tables.find((t) => t.name === "customers")!;
    expect(made.columns.map((c) => c.name)).toEqual(expect.arrayContaining(["created_at", "place", "place.city", "bought", "code", "customer_id"]));
    expect(made.indexes.map((i) => [i.columns.join(), i.unique])).toEqual(expect.arrayContaining([["code", true], ["customer_id", false]]));
    expect(kept.columns.map((c) => c.name)).toContain("vat number");
    expect(await adapter.definition(kept)).toContain('minimum: NumberDecimal("0.10")');
    const id = (await run("db.customers.findOne({}, { _id: 1 })")).rows[0][0];
    const visit = (rest: string) => write(`db.getCollection("shop-visits").insertOne({ created_at: new Date(), customer_id: ObjectId("${id}")${rest} })`);
    await visit(', place: { city: "Porto" }, bought: ["tea"]');
    // Sparse: any number may go without a code.
    await visit(', place: { city: "Bristol" }');
    await expect(visit("")).rejects.toMatchObject({ extra: { sql: { detail: expect.stringContaining("place is missing") } } });
    await expect(visit(', place: { city: "Porto" }, bought: [5]')).rejects.toMatchObject({ code: "query" });
    // The document that was there before the new rule can still be changed.
    expect(await write("db.customers.updateOne({ name: 'Kelp & Sons' }, { $set: { credit: NumberDecimal('5') } })")).toMatchObject({ affected: 1 });
    const linked = await adapter.introspect();
    expect(linked.relations).toContainEqual(expect.objectContaining({ source: `${scratch}.shop-visits`, sourceColumns: ["customer_id"], target: `${scratch}.customers`, indexed: true }));
    await write('db.getCollection("shop-visits").drop()');
    await write("db.customers.drop()");
  });
});

describe("odd collections", () => {
  it("handles awkward names, empty values and exact numbers", async () => {
    const { Long, Decimal128, Binary, Timestamp, UUID } = await import("mongodb");
    const odd = 'Mixed "case" $5.tab', id = new UUID();
    await root.db(scratch).collection<{ _id: unknown }>("odd things").insertMany([
      { _id: id, "a b": "x\ny", n: Long.fromString("9223372036854775807"), d: Decimal128.fromString("1E+400"), b: new Binary(Buffer.from([0, 255])), t: new Timestamp({ t: 1, i: 2 }), "": "blank", list: [], nested: { deep: { deeper: [{ x: 1 }, { x: "two" }] } } },
      { _id: "text", "a b": null, n: 1.5, d: Infinity, "with.dot": 1, $dollar: 2 }, { _id: 5 }, { _id: { a: 1, b: 2 } }, { _id: null },
    ] as never);
    const snap = await adapter.introspect(), t = snap.tables.find((x) => x.name === "odd things")!;
    expect(t.rowEstimate).toBe(5);
    const page = await adapter.browse(t, browseRequest.parse({ schema: scratch, table: t.name, pageSize: 50 }));
    const at = (r: number, name: string) => page.rows[r][page.columns.findIndex((c) => c.name === name)];
    const row = page.rows.findIndex((r) => r[0] === id.toString());
    expect(page.rows).toHaveLength(5);
    expect([at(row, "n"), at(row, "d"), at(row, "b"), at(row, "list")]).toEqual(["9223372036854775807", "1E+400", "0x00ff", "[]"]);
    expect((await adapter.row(t, { _id: id.toString() })).row?.[0]).toBe(id.toString());
    expect((await run(page.sql)).rows).toHaveLength(5);
    for (let p = 0, after: string[] | undefined; p < 5; p++) {
      const one = await adapter.browse(t, browseRequest.parse({ schema: scratch, table: t.name, pageSize: 1, page: p, ...(after?.[0] ? { after } : {}) }));
      expect(one.rows[0]?.[0], String(p)).toBe(page.rows[p][0]);
      after = one.rows[0][0] === null ? undefined : [one.rows[0][0]];
    }
    expect(odd).toContain("$");
    await root.db(scratch).collection("odd things").drop();
  });

  it("opens a database with nothing in it", async () => {
    const empty = `${scratch}_empty`;
    await root.db(empty).createCollection("x");
    await root.db(empty).dropCollection("x");
    const admin = await connect({ database: "admin", username: "quarry_admin", password: "admin-password" });
    expect((await admin.probe()).state).toBe("connected");
    expect((await admin.introspect()).tables.some((t) => t.name.startsWith("system."))).toBe(false);
  });
});
