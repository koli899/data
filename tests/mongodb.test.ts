import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMongoAdapter } from "@/server/adapters/mongodb";
import type { DatabaseAdapter } from "@/server/adapters/types";
import { browseRequest, countRequest, exportRequest } from "@/shared/browse";
import { AGGREGATES, BUCKETS, chartSpec, chartSql, missing, shape, suggestCharts, type Aggregate } from "@/shared/chart";
import { findIssues, indexSnapshot } from "@/shared/derive";
import { toMermaid } from "@/shared/ddl";
import type { DatabaseSnapshot } from "@/shared/metadata";
import { shellLookup } from "@/shared/mongo/print";
import { isTextPlan, queryRequest } from "@/shared/query";

// The server from docker-compose.yml, or another one that holds the same sample.
const port = Number(process.env.MONGODB_TEST_PORT ?? 57017);
const never = new AbortController().signal;
const ask = (sql: string, extra = {}) => queryRequest.parse({ runId: crypto.randomUUID(), sql, ...extra });
const total = (values: (number | null)[]) => values.reduce<number>((n, v) => n + (v ?? 0), 0);

let adapter: DatabaseAdapter;
let snap: DatabaseSnapshot;
const table = (name: string) => snap.tables.find((t) => t.name === name)!;
const column = (t: string, c: string) => table(t).columns.find((x) => x.name === c)!;
const run = (text: string, extra = {}) => adapter.execute(ask(text, extra), never);
const rows = async (text: string, extra = {}) => (await run(text, extra)).rows;
const one = async (text: string) => Number((await rows(text))[0][0]);
const get = (name: string, o: object = {}) => adapter.browse(table(name), browseRequest.parse({ schema: "tidewater", table: name, ...o }));
const count = (name: string, o: object = {}) => adapter.count(table(name), countRequest.parse({ schema: "tidewater", table: name, exact: true, ...o }));
const where = (...filters: [string, string, string?][]) => ({ filters: filters.map(([c, op, value]) => ({ column: c, op, ...(value === undefined ? {} : { value }) })) });
/** One field of every document on the page. */
const col = async (name: string, c: string, o: object = {}) => { const r = await get(name, { pageSize: 200, ...o }); const i = r.columns.findIndex((x) => x.name === c); return r.rows.map((x) => x[i]); };

beforeAll(async () => {
  adapter = await createMongoAdapter({ host: "127.0.0.1", port, database: "tidewater", username: "quarry_reader", password: "reader-password", sslMode: "prefer", sslCa: null });
  snap = await adapter.introspect();
}, 60_000);
afterAll(() => adapter?.close());

describe("structure", () => {
  it("reports a working connection and finds out where the user is kept", async () => {
    expect(await adapter.probe()).toMatchObject({ state: "connected", version: expect.stringMatching(/^\d+\.\d+\.\d+/), canWrite: false, encrypted: false, authSource: "admin" });
  });

  it("lists collections, views and time series", () => {
    expect(snap).toMatchObject({ engine: "mongodb", database: "tidewater", user: "quarry_reader", isReplica: false, schemas: [{ name: "tidewater" }] });
    expect(Object.fromEntries(snap.tables.map((t) => [t.name, t.kind]))).toEqual({
      accounts: "table", archive: "table", daily_revenue: "view", open_orders: "view", orders: "table", page_events: "table", producers: "table", products: "table", reviews: "table", sessions: "table", settings: "table", shipments: "table", temperatures: "timeseries", users: "table",
    });
    expect(table("orders")).toMatchObject({ id: "tidewater.orders", rowEstimate: 8000, primaryKey: ["_id"], junction: false });
    expect(table("orders").sizeBytes).toBeGreaterThan(500_000);
    expect(table("daily_revenue")).toMatchObject({ rowEstimate: null, primaryKey: [] });
    expect(table("archive")).toMatchObject({ rowEstimate: 0 });
  });

  it("finds the same structure each time, although it reads a random sample", async () => {
    // orders.notes is in fewer than 3 of 100 documents.
    const shape = (s: DatabaseSnapshot) => s.tables.map((t) => `${t.name}: ${t.columns.map((c) => `${c.name} ${c.type}`).join(", ")}`);
    for (let i = 0; i < 6; i++) expect(shape(await adapter.introspect())).toEqual(shape(snap));
  });

  it("learns the fields from documents and from the rules for them", () => {
    expect(column("orders", "_id")).toMatchObject({ type: "objectId", family: "uuid", nullable: false });
    expect(column("orders", "status")).toMatchObject({ family: "enum", nullable: false, enumValues: ["pending", "paid", "packed", "shipped", "delivered", "cancelled"] });
    expect(column("orders", "total")).toMatchObject({ type: "decimal", family: "number", comment: expect.stringContaining("Sum of the lines") });
    expect(column("orders", "placed_by")).toMatchObject({ nullable: true, seen: expect.closeTo(0.92, 1) });
    expect(column("orders", "ship_to.city")).toMatchObject({ nested: true, type: "string" });
    expect(column("orders", "items.quantity")).toMatchObject({ nested: true, lists: ["items"], family: "number" });
    expect(column("orders", "notes").nullable).toBe(true);
    // Hardly any order has one, so only the rule tells.
    expect(column("orders", "gift_message")).toMatchObject({ type: "string", nullable: true, comment: "Printed on the card" });
    expect(column("accounts", "tags")).toMatchObject({ family: "array", lists: ["tags"] });
    expect(column("orders", "currency").few).toBe(true);
    expect(column("orders", "number").few).toBeUndefined();
    expect(column("settings", "_id").type.split(" | ").length).toBeGreaterThan(1);
  });

  it("reads indexes with everything that makes them special", () => {
    const index = (t: string, name: string) => table(t).indexes.find((i) => i.name === name);
    expect(index("orders", "_id_")).toMatchObject({ primary: true, unique: true, columns: ["_id"] });
    expect(index("orders", "number_1")).toMatchObject({ unique: true, primary: false });
    expect(index("orders", "account_id_1_placed_at_-1")?.columns).toEqual(["account_id", "placed_at"]);
    expect(index("products", "published_by_category")?.predicate).toContain("published");
    expect(index("products", "search")).toMatchObject({ method: "text", columns: expect.arrayContaining(["name", "description"]) });
    expect(index("accounts", "addresses.location_2dsphere")?.method).toBe("2dsphere");
    expect(index("sessions", "last_used_at_1")?.definition).toContain("expireAfterSeconds: 3600");
  });

  it("finds references by looking ids up", () => {
    const links = snap.relations.map((r) => [`${r.source.slice(10)}.${r.sourceColumns[0]}`, r.target.slice(10), r.cardinality, r.optional, r.indexed]);
    expect(links).toEqual(expect.arrayContaining([
      ["orders.account_id", "accounts", "one-to-many", false, true], ["orders.placed_by", "users", "one-to-many", true, false], ["orders.items.product_id", "products", "many-to-many", false, false],
      ["accounts.parent_account_id", "accounts", "one-to-many", true, true], ["users.account_ids", "accounts", "many-to-many", false, true], ["products.producer_id", "producers", "one-to-many", false, false],
      ["shipments.order_id", "orders", "one-to-one", false, true], ["reviews.product_id", "products", "one-to-many", false, true],
    ]));
    for (const r of snap.relations) expect(r.found!.matched, r.id).toBeGreaterThan(0);
    expect(snap.dependencies).toEqual(expect.arrayContaining([{ source: "tidewater.daily_revenue", target: "tidewater.orders" }, { source: "tidewater.open_orders", target: "tidewater.accounts" }]));
    expect(toMermaid(snap, new Set(snap.tables.map((t) => t.id)))).toMatch(/products \}o--o\{ .*orders/);
    expect(indexSnapshot(snap).neighbours.get("tidewater.orders")?.size).toBeGreaterThan(3);
    const issues = Object.fromEntries(findIssues(snap).map((i) => [i.id, i.items.map((x) => x.label)]));
    expect(issues["unindexed-fk"]).toContain("tidewater.orders (placed_by)");
    expect(issues["no-pk"]).toBeUndefined();
  });

  it("writes definitions that say what was set", async () => {
    const orders = (await adapter.definition(table("orders")))!;
    for (const part of ['db.createCollection("orders"', "$jsonSchema", "db.orders.createIndex({ number: 1 }, { unique: true", 'name: "open_by_status"']) expect(orders).toContain(part);
    expect(await adapter.definition(table("daily_revenue"))).toContain('db.createView("daily_revenue", "orders"');
    expect(await adapter.definition(table("temperatures"))).toContain('timeField: "at"');
  });
});

describe("documents", () => {
  it("pages the same way by key and by number", async () => {
    const first = await get("orders", { pageSize: 25 });
    expect(first.rows).toHaveLength(25);
    expect(first.hasMore).toBe(true);
    expect(first.columns.slice(0, 5).map((c) => c.name)).toEqual(["_id", "number", "account_id", "placed_by", "status"]);
    const key = [first.rows[24][0]!];
    expect((await get("orders", { pageSize: 25, page: 1, after: key })).rows).toEqual((await get("orders", { pageSize: 25, page: 1 })).rows);
    expect(await get("orders", { pageSize: 100, page: 79 })).toMatchObject({ rows: { length: 100 }, hasMore: false });
    // Ids of different types have an order too.
    const mixed = await get("settings", { pageSize: 2 });
    expect((await get("settings", { pageSize: 2, page: 1, after: [mixed.rows[1][0]!] })).rows.map((r) => r[0])).toEqual((await get("settings", { pageSize: 2, page: 1 })).rows.map((r) => r[0]));
  });

  it("sorts, filters and searches like the shell does", async () => {
    const totals = (await col("orders", "total", { sort: [{ column: "total", desc: true }] })).map(Number);
    expect(totals).toEqual([...totals].sort((a, b) => b - a));
    const same = async (filters: ReturnType<typeof where>, truth: string) => { const n = (await count("orders", filters)).count; expect(n, truth).toBe(await one(`db.orders.countDocuments(${truth})`)); expect(n).toBeGreaterThan(0); };
    await Promise.all([
      same(where(["status", "eq", "paid"]), '{ status: "paid" }'), same(where(["status", "in", "paid, packed"]), '{ status: { $in: ["paid", "packed"] } }'), same(where(["total", "gte", "1200.50"]), '{ total: { $gte: NumberDecimal("1200.50") } }'),
      same(where(["ship_to.city", "eq", "Porto"]), '{ "ship_to.city": "Porto" }'), same(where(["items.quantity", "gt", "20"]), '{ "items.quantity": { $gt: 20 } }'), same(where(["notes", "null"]), "{ notes: null }"),
      same(where(["placed_at", "lt", "2024-12-01"], ["status", "neq", "cancelled"]), '{ placed_at: { $lt: ISODate("2024-12-01") }, status: { $ne: "cancelled" } }'), same(where(["placed_by", "notnull"]), "{ placed_by: { $ne: null } }"),
    ]);
    const id = (await get("orders")).rows[3];
    expect((await get("orders", where(["_id", "eq", id[0]!]))).rows).toEqual([id]);
    expect((await get("orders", where(["account_id", "eq", id[2]!]))).rows.length).toBeGreaterThan(0);
    const found = await get("products", { search: "LIGHTHOUSE", pageSize: 200 });
    expect(found.rows.length).toBeGreaterThan(0);
    expect(await count("products", { search: "LIGHTHOUSE" })).toEqual({ count: found.rows.length, exact: true });
    expect((await get("products", where(["name", "contains", ".*"]))).rows).toHaveLength(0);
  });

  it("shows a statement that finds the same documents", async () => {
    const seen = await get("orders", { ...where(["status", "in", "paid, packed"], ["total", "gt", "100"], ["ship_to.city", "contains", "po"], ["placed_at", "gte", "2025-06-01"]), search: "a", sort: [{ column: "total", desc: true }], pageSize: 25 });
    expect(seen.rows.length).toBeGreaterThan(0);
    const again = await run(seen.sql);
    expect(again.rows.map((r) => r[0])).toEqual(seen.rows.map((r) => r[0]));
    const mixed = await get("settings", { page: 1, pageSize: 25 });
    expect((await run(mixed.sql)).rows).toHaveLength(mixed.rows.length);
  });

  it("treats hostile input as data", async () => {
    for (const value of ['{ "$gt": "" }', "$where", '"}); db.dropDatabase(); //', "[object Object]", "\0", "(((((", "a".repeat(5000)]) {
      expect((await get("products", { search: value.slice(0, 200) })).rows, value.slice(0, 20)).toHaveLength(0);
      expect((await get("products", where(["name", "eq", value.slice(0, 1000)]))).rows, value.slice(0, 20)).toHaveLength(0);
    }
    for (const name of ["$where", "name.$gt", "$expr"]) {
      await expect(get("products", where([name, "eq", "1"])), name).rejects.toMatchObject({ code: "invalid" });
      await expect(get("products", { sort: [{ column: name, desc: false }] }), name).rejects.toMatchObject({ code: "invalid" });
    }
    for (const value of ["abc", "2025-02-30", "31/01/2025"]) await expect(get("orders", where(["placed_at", "gte", value])), value).rejects.toMatchObject({ code: "query" });
    await expect(get("orders", where(["total", "lt", "abc"]))).rejects.toMatchObject({ code: "query" });
  });

  it("keeps every digit, and shows what's missing as missing", async () => {
    const order = await adapter.row(table("orders"), { _id: (await get("orders")).rows[0][0]! });
    const cell = (name: string) => order.row![order.columns.findIndex((c) => c.name === name)];
    expect(cell("total")).toMatch(/^\d+\.\d\d$/);
    expect(cell("placed_at")).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d.*Z$/);
    expect(JSON.parse(cell("items")!)[0]).toMatchObject({ product_id: { $oid: expect.stringMatching(/^[\da-f]{24}$/) } });
    expect((await col("orders", "notes")).filter((v) => v === null).length).toBeGreaterThan(100);
    expect((await adapter.row(table("orders"), { _id: "0".repeat(24) })).row).toBeNull();
    expect((await adapter.row(table("settings"), { _id: "2026" })).row?.[0]).toBe("2026");
    expect((await adapter.row(table("producers"), { _id: "terra-alta" })).row?.[1]).toBe("Terra Alta");
  });

  it("exports everything once", async () => {
    const all = async (name: string, o: object) => {
      const out: { columns: string[]; rows: number; first?: string | null; json: string[] } = { columns: [], rows: 0, json: [] };
      for await (const b of adapter.stream(table(name), exportRequest.parse({ schema: "tidewater", table: name, ...o }), never)) { out.columns = b.columns.map((c) => c.name); out.rows += b.rows.length; for (const r of b.rows) expect(r).toHaveLength(b.columns.length); out.json.push(...(b.json ?? [])); }
      return out;
    };
    const csv = await all("orders", { format: "csv" });
    expect(csv.rows).toBe(8000);
    // Rare fields are in the header even when the first documents don't have them.
    expect(csv.columns).toEqual(expect.arrayContaining(["_id", "notes", "payment"]));
    expect(await all("orders", { format: "csv", columns: ["status", "number"] })).toMatchObject({ rows: 8000, columns: ["status", "number"] });
    const json = await all("accounts", { format: "json", ...where(["kind", "eq", "cafe"]) });
    expect(json.json).toHaveLength(json.rows);
    const account = JSON.parse(json.json.find((d) => d.includes("credit_limit"))!);
    expect(account).toMatchObject({ _id: { $oid: expect.any(String) }, credit_limit: { $numberDecimal: expect.any(String) }, kind: "cafe" });
    // Walking away early must release the session, every time.
    for (let i = 0; i < 6; i++) for await (const _ of adapter.stream(table("page_events"), exportRequest.parse({ schema: "tidewater", table: "page_events", format: "csv" }), never)) break;
    expect((await adapter.probe()).state).toBe("connected");
  });
});

describe("statements", () => {
  it("runs what people run most", async () => {
    const found = await run('db.orders.find({ status: "paid" }, { number: 1, total: 1 }).sort({ total: -1 }).limit(3)');
    expect(found.columns.map((c) => [c.name, c.family])).toEqual([["_id", "uuid"], ["number", "number"], ["total", "number"]]);
    expect(found).toMatchObject({ rows: { length: 3 }, limited: false, command: "find", affected: null });
    expect(await run("db.orders.find()", { limit: 10 })).toMatchObject({ rows: { length: 10 }, limited: true });
    const groups = await rows('db.orders.aggregate([{ $group: { _id: "$currency", n: { $sum: 1 } } }, { $sort: { n: -1 } }])');
    expect(groups[0][0]).toBe("EUR");
    expect(total(groups.map((r) => Number(r[1])))).toBe(8000);
    expect((await rows('db.orders.distinct("status")')).map((r) => r[0]).sort()).toEqual(["cancelled", "delivered", "packed", "paid", "pending", "shipped"]);
    expect(await one("db.orders.find({ status: 'paid' }).count()")).toBe(await one("db.orders.countDocuments({ status: 'paid' })"));
    expect((await rows("show collections")).length).toBeGreaterThanOrEqual(14);
    for (const text of ["db.orders.findOne()", "db.orders.getIndexes()", "db.orders.stats()", "db.stats()", "db.getCollectionNames()", "db.version()", "show dbs", "db.runCommand({ ping: 1 })", "db.orders.estimatedDocumentCount()"]) expect((await rows(text)).length, text).toBeGreaterThan(0);
    expect((await rows("db.archive.find()")).length).toBe(0);
  });

  it("follows every reference with a query that works", async () => {
    for (const r of snap.relations) {
      const [source, target] = [snap.tables.find((t) => t.id === r.source)!, snap.tables.find((t) => t.id === r.target)!];
      const result = await run(shellLookup(source.name, r.sourceColumns[0], target.name, r.targetColumns[0], source.columns.map((c) => c.name)), { limit: 100 });
      const at = result.columns.findIndex((c) => c.name.startsWith(target.name));
      expect(result.rows.some((x) => x[at] !== null && x[at] !== "[]"), r.id).toBe(true);
    }
  });

  it("draws a plan as a tree", async () => {
    const plan = await run('db.orders.find({ account_id: ObjectId("65a4a4a07e1d3a0b57000001") }).explain("executionStats")');
    expect(isTextPlan(plan)).toBe(true);
    expect(plan.rows.map((r) => r[0]).join("\n")).toMatch(/account_id_1_placed_at_-1/);
    expect((await rows('db.orders.aggregate([{ $match: { notes: "x" } }, { $group: { _id: "$status" } }]).explain()')).length).toBeGreaterThan(1);
  });

  it("points at the failing text", async () => {
    const fails = (text: string, extra: object) => expect(run(text), text).rejects.toMatchObject(extra);
    await fails("db.orders.find({\n  total: { $gt: 5 \n)", { code: "query", extra: { sql: { line: 3 } } });
    await fails("db.orders.find({ total: { $gtt: 5 } })", { code: "query", message: expect.stringContaining("$gtt") });
    await fails("db.orders.fnd({})", { code: "query", message: expect.stringContaining("fnd") });
    await fails("db.orders.find({}, {}, { sorted: 1 })", { code: "query", message: expect.stringContaining("sorted") });
    await fails("db.orders.find().forEach(x)", { code: "query" });
    await fails("SELECT * FROM orders", { code: "query" });
  });
});

describe("charts", () => {
  const chart = async (name: string, input: Record<string, unknown>) => {
    const spec = chartSpec.parse({ table: `tidewater.${name}`, ...input });
    expect(missing(spec, table(name)), JSON.stringify(input)).toBeNull();
    const result = await run(chartSql(spec, table(name), "mongo"), { source: "chart", limit: 5000 });
    return shape(spec, result.columns, result.rows);
  };
  const bars = async (name: string, input: Record<string, unknown>) => { const s = await chart(name, input); if (s.kind !== "category") throw new Error("expected categories"); return s; };

  it("adds up to what's in the collection", async () => {
    const revenue = await one('db.orders.aggregate([{ $group: { _id: null, n: { $sum: "$total" } } }, { $project: { _id: 0 } }])');
    for (const bucket of BUCKETS) {
      const s = await bars("orders", { type: "area", x: "placed_at", agg: "sum", y: "total", bucket: typeof bucket === "string" ? bucket : (bucket as { value: string }).value ?? bucket });
      expect(s.time).toBe(true);
      if (s.labels.length < 4000) expect(total(s.series[0].values), String(bucket)).toBeCloseTo(revenue, 0);
    }
    expect(total((await bars("orders", { type: "bar", x: "status" })).series[0].values)).toBe(8000);
    expect(total((await bars("orders", { type: "donut", x: "currency" })).series[0].values)).toBe(8000);
    expect(total((await bars("orders", { type: "bar", x: "ship_to.city", group: "status" })).series.flatMap((s) => s.values))).toBe(8000);
    // One line per item: more than there are orders.
    const lines = await one('db.orders.aggregate([{ $unwind: "$items" }, { $count: "n" }])');
    expect(lines).toBeGreaterThan(8000);
    expect(total((await bars("orders", { type: "bar", x: "items.name", top: 50, group: "status" })).series.flatMap((s) => s.values))).toBeLessThanOrEqual(lines);
    expect(total((await bars("orders", { type: "bar", x: "currency", agg: "sum", y: "items.quantity" })).series[0].values)).toBe(await one('db.orders.aggregate([{ $unwind: "$items" }, { $group: { _id: null, n: { $sum: "$items.quantity" } } }, { $project: { _id: 0 } }])'));
  }, 60_000);

  it("works out every kind of summary the same way as by hand", async () => {
    const values = (await rows('db.reviews.find({}, { _id: 0, rating: 1 })', { limit: 5000 })).map((r) => Number(r[0])).sort((a, b) => a - b), sum = total(values), n = values.length;
    const truth: Record<Aggregate, number> = { count: n, sum, avg: sum / n, min: values[0], max: values[n - 1], distinct: new Set(values).size, median: (values[Math.floor((n - 1) / 2)] + values[Math.ceil((n - 1) / 2)]) / 2 };
    const only = { ...table("reviews"), name: "reviews" };
    for (const agg of Object.keys(AGGREGATES) as Aggregate[]) {
      const spec = chartSpec.parse({ table: only.id, type: "bar", x: "rating", agg, y: agg === "count" ? null : "rating", top: 20 });
      // Group everything together, to compare with one number.
      const text = chartSql({ ...spec, x: "body_never_there" }, { ...only, columns: [...only.columns, { ...column("reviews", "body"), name: "body_never_there" }] }, "mongo");
      const r = await rows(text);
      expect(r, agg).toHaveLength(1);
      expect(Number(r[0][1]), agg).toBeCloseTo(truth[agg], 3);
    }
  });

  it("draws histograms and scatters", async () => {
    const h = await chart("page_events", { type: "histogram", x: "duration_ms", bins: 20 });
    expect(JSON.stringify(h)).toContain("[");
    const spec = chartSpec.parse({ table: "tidewater.page_events", type: "histogram", x: "duration_ms", bins: 20 });
    expect(total((await rows(chartSql(spec, table("page_events"), "mongo"))).map((r) => Number(r[3])))).toBe(50_000);
    expect((await chart("products", { type: "scatter", x: "weight_g", y: "price", group: "category" })).kind).toBe("points");
    expect(chartSql(chartSpec.parse({ table: "tidewater.page_events", type: "scatter", x: "duration_ms", y: "duration_ms" }), table("page_events"), "mongo")).toContain("$sample");
  });

  it("refuses two lists that have nothing to do with each other", () => {
    const spec = chartSpec.parse({ table: "tidewater.accounts", type: "bar", x: "tags", group: "addresses.city" });
    expect(missing(spec, table("accounts"))).toMatch(/list/);
  });

  it("suggests charts that all have something to show", async () => {
    const ideas = suggestCharts(snap);
    expect(ideas.length).toBeGreaterThan(3);
    for (const idea of ideas) {
      const t = snap.tables.find((x) => x.id === idea.spec.table)!;
      expect(missing(idea.spec, t), idea.title).toBeNull();
      expect((await rows(chartSql(idea.spec, t, "mongo"), { limit: 5000 })).length, idea.title).toBeGreaterThan(1);
    }
  });
});
