import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DatabaseAdapter } from "@/server/adapters/types";
import { browseRequest, countRequest, exportRequest, type Filter } from "@/shared/browse";
import { AGGREGATES, BUCKETS, chartSpec, chartSql, missing, shape, suggestCharts, type Aggregate } from "@/shared/chart";
import { addReference, checkDraft, draftSql, importTable, newColumn, newTable, type Draft } from "@/shared/design";
import { findIssues, indexSnapshot } from "@/shared/derive";
import type { DatabaseSnapshot } from "@/shared/metadata";
import { isTextPlan } from "@/shared/query";
import { splitStatements } from "@/shared/sql";
import { buildSample } from "../sample/sqlite/build.mjs";
import { ask, never, testServer } from "./sqlite-files";

const server = testServer();
const total = (values: (number | null)[]) => values.reduce<number>((n, v) => n + (v ?? 0), 0);

let adapter: DatabaseAdapter;
let snap: DatabaseSnapshot;
const table = (name: string, from = snap) => from.tables.find((t) => t.name === name)!;
const column = (t: string, c: string, from = snap) => table(t, from).columns.find((x) => x.name === c)!;
const rows = async (sql: string, extra = {}) => (await adapter.execute(ask(sql, extra), never)).rows;
beforeAll(async () => {
  buildSample(path.join(server.folder, "tidewater.db"));
  server.make("second.db", "CREATE TABLE a (id INTEGER PRIMARY KEY)");
  adapter = await server.open("tidewater.db");
  snap = await adapter.introspect();
}, 60_000);
afterAll(() => server.remove());

describe("schema", () => {
  it("shows the file and the others in its folder", () => {
    expect(snap).toMatchObject({ engine: "sqlite", database: "tidewater.db", user: "", isReplica: false, version: expect.stringMatching(/^3\./) });
    expect(snap.schemas).toEqual([{ name: "main", comment: null }]);
    expect(snap.siblings.map((s) => [s.name, s.current])).toEqual([["second.db", false], ["tidewater.db", true]]);
    expect(snap.sizeBytes).toBeGreaterThan(1_000_000);
    // The tables that full-text search keeps for itself stay out of the way.
    expect(snap.tables.filter((t) => t.name.startsWith("products_search")).map((t) => t.name)).toEqual(["products_search"]);
    expect(snap.tables.some((t) => t.name.startsWith("sqlite_"))).toBe(false);
  });

  it("describes tables, columns and keys", () => {
    expect(table("orders")).toMatchObject({ kind: "table", primaryKey: ["id"], rowEstimate: 16_000 });
    expect(table("orders").sizeBytes).toBeGreaterThan(500_000);
    expect(column("orders", "id")).toMatchObject({ type: "INTEGER", family: "number", identity: true, nullable: false });
    expect(column("orders", "status")).toMatchObject({ family: "enum", default: "'draft'", enumValues: ["draft", "placed", "paid", "shipped", "delivered", "cancelled"], nullable: false });
    expect(column("orders", "total")).toMatchObject({ type: "DECIMAL(12,2)", family: "number", default: "0" });
    expect(column("accounts", "is_active")).toMatchObject({ family: "boolean", default: "TRUE" });
    expect(column("accounts", "settings").family).toBe("json");
    expect(column("accounts", "parent_account_id").nullable).toBe(true);
    expect(column("products", "price_per_kg")).toMatchObject({ generated: "stored", default: null });
    expect(column("carriers", "logo").family).toBe("binary");
    expect(table("products").indexes.find((i) => i.name === "products_shop_idx")).toMatchObject({ predicate: "is_published", columns: ["created_at"], definition: expect.stringContaining("created_at DESC") });
    expect(table("users").indexes.find((i) => i.name === "users_name_idx")?.columns).toEqual(["lower(full_name)"]);
    expect(table("regions").constraints).toContainEqual({ name: "regions_country_name_key", type: "unique", columns: ["country", "name"], definition: "UNIQUE (country, name)" });
    expect(table("accounts").constraints.filter((c) => c.type === "check")).toContainEqual({ name: "credit_limit_not_negative", type: "check", columns: ["credit_limit"], definition: "CHECK (credit_limit >= 0)" });
    expect(table("daily_revenue")).toMatchObject({ kind: "view", rowEstimate: null });
  });

  it("learns from the rows what SQLite has no types for", () => {
    expect(column("users", "last_seen_at")).toMatchObject({ family: "datetime", epoch: "s" });
    expect(column("page_events", "occurred_at")).toMatchObject({ family: "datetime", epoch: "ms" });
    expect(column("page_events", "properties").family).toBe("json");
    expect(column("producers", "certifications").family).toBe("json");
    expect(column("stock_levels", "counted_at").family).toBe("datetime");
    expect(column("users", "email").family).toBe("text");
    // Views have no types of their own either.
    expect(Object.fromEntries(table("daily_revenue").columns.map((c) => [c.name, c.family]))).toEqual({ day: "datetime", orders: "number", revenue: "number" });
  });

  it("draws relationships from real keys", () => {
    const rel = (from: string, to: string) => snap.relations.find((r) => r.source === `main.${from}` && r.target === `main.${to}`)!;
    expect(rel("user_profiles", "users").cardinality).toBe("one-to-one");
    expect(rel("payments", "orders").cardinality).toBe("one-to-one");
    expect(rel("orders", "accounts")).toMatchObject({ cardinality: "one-to-many", optional: false, sourceColumns: ["account_id"], targetColumns: ["id"], indexed: true });
    expect(rel("orders", "users")).toMatchObject({ optional: true, onDelete: "SET NULL" });
    expect(rel("accounts", "accounts")).toBeDefined();
    expect(table("product_tags").junction).toBe(true);
    expect(table("memberships").junction).toBe(true);
    expect(table("order_items").junction).toBe(false);
    expect(new Set(snap.relations.map((r) => r.id)).size).toBe(snap.relations.length);
    expect(snap.dependencies.filter((d) => d.source === "main.low_stock").map((d) => d.target).sort()).toEqual(["main.products", "main.stock_levels", "main.warehouses"]);
    const issues = Object.fromEntries(findIssues(snap).map((f) => [f.id, f.items.map((i) => i.tableId)]));
    // The search table can't have a key, so it isn't blamed for that.
    expect(issues["no-pk"]).toEqual(["main.page_events"]);
    expect(table("products_search")).toMatchObject({ kind: "virtual", primaryKey: [] });
    expect(issues.isolated).toContain("main.exchange_rates");
    expect(indexSnapshot(snap).neighbours.get("main.payments")).toEqual(new Set(["main.orders"]));
  });

  it("prints the SQL as it was written", async () => {
    const accounts = await adapter.definition(table("accounts"));
    expect(accounts).toMatch(/^CREATE TABLE accounts \([\s\S]*-- set for branches of a larger group[\s\S]*\);/);
    expect(accounts).toContain("CREATE INDEX accounts_parent_idx ON accounts (parent_account_id);");
    expect(accounts).toMatch(/CREATE TRIGGER accounts_touch[\s\S]*END;$/);
    expect(await adapter.definition(table("daily_revenue"))).toMatch(/^SELECT date\(o\.placed_at\)[\s\S]*GROUP BY 1;$/);
  });
});

describe("records", () => {
  const get = (name: string, o: object = {}, from = adapter, s = snap) => from.browse(table(name, s), browseRequest.parse({ schema: "main", table: name, pageSize: 50, ...o }));
  const at = (name: string, c: string) => table(name).columns.findIndex((x) => x.name === c);
  const count = (name: string, o: object = {}) => adapter.count(table(name), countRequest.parse({ schema: "main", table: name, ...o }));

  it("pages by key and by offset to the same rows", async () => {
    for (const name of ["orders", "order_items", "exchange_rates"]) {
      const first = await get(name), pk = table(name).primaryKey.map((k) => first.rows[49][at(name, k)]!);
      expect(first).toMatchObject({ hasMore: true });
      expect((await get(name, { page: 1, after: pk })).rows, name).toEqual((await get(name, { page: 1 })).rows);
    }
    expect(await get("orders", { page: 319 })).toMatchObject({ hasMore: false });
    expect((await get("page_events")).rows).toHaveLength(50);
  });

  it("sorts, filters and searches", async () => {
    const name = "products", all = (o: object) => get(name, { pageSize: 500, ...o });
    const col = async (c: string, o: object) => (await all(o)).rows.map((r) => r[at(name, c)]);
    const where = (...filters: [string, Filter["op"], string?][]) => ({ filters: filters.map(([c, op, value = ""]) => ({ column: c, op, value })) });
    const prices = (await col("price", { sort: [{ column: "price", desc: true }] })).map(Number);
    expect(prices).toHaveLength(380);
    expect(prices).toEqual([...prices].sort((a, b) => b - a));
    const heavy = await all(where(["weight_g", "eq", "500"], ["price", "gte", "20"]));
    expect(heavy.rows.length).toBeGreaterThan(0);
    expect(heavy.rows.every((r) => r[at(name, "weight_g")] === "500" && Number(r[at(name, "price")]) >= 20)).toBe(true);
    expect(new Set(await col("description", where(["description", "null"])))).toEqual(new Set([null]));
    expect(new Set(await col("weight_g", where(["weight_g", "in", "250, 1000"])))).toEqual(new Set(["250", "1000"]));
    expect(new Set(await col("is_published", where(["is_published", "eq", "false"])))).toEqual(new Set(["false"]));
    // Rows without a value are kept: they don't equal it either.
    expect(new Set(await col("lot_id", where(["lot_id", "neq", "7"]))).has(null)).toBe(true);
    const found = await all({ search: "LIGHTHOUSE" });
    expect(found.rows.length).toBeGreaterThan(0);
    expect(await count(name, { search: "LIGHTHOUSE" })).toEqual({ count: found.rows.length, exact: true });
    expect((await all(where(["name", "contains", "%"]))).rows).toHaveLength(0);
    expect((await get("accounts", where(["settings", "contains", "DARK"]))).rows.length).toBeGreaterThan(0);
  });

  it("filters dates however they're stored", async () => {
    const recent = async (name: string, c: string, truth: string) => {
      const since = (await rows("SELECT date('now', '-20 days')"))[0][0]!;
      const found = await count(name, { filters: [{ column: c, op: "gte", value: since }], exact: true });
      expect(found.count, name).toBe(Number((await rows(truth.replace("$", `'${since}'`)))[0][0]));
      expect(found.count).toBeGreaterThan(0);
      expect((await get(name, { filters: [{ column: c, op: "gte", value: "2090-01-01" }] })).rows).toHaveLength(0);
    };
    await recent("orders", "placed_at", "SELECT count(*) FROM orders WHERE placed_at >= $");
    await recent("users", "last_seen_at", "SELECT count(*) FROM users WHERE last_seen_at >= unixepoch($)");
    await recent("page_events", "occurred_at", "SELECT count(*) FROM page_events WHERE occurred_at >= unixepoch($) * 1000");
    await recent("stock_levels", "counted_at", "SELECT count(*) FROM stock_levels WHERE counted_at >= $");
  });

  it("shows SQL that finds the same rows", async () => {
    const filters = [{ column: "name", op: "contains", value: "tide" }, { column: "price", op: "gt", value: "12.5" }, { column: "is_published", op: "eq", value: "true" }, { column: "lot_id", op: "neq", value: "3" }, { column: "created_at", op: "lt", value: "2090-01-01 10:00" }];
    const seen = await get("products", { filters, sort: [{ column: "sku", desc: true }] });
    expect(seen.rows.length).toBeGreaterThan(3);
    expect(seen.sql).not.toContain("?");
    expect((await rows(seen.sql)).map((r) => r[2])).toEqual(seen.rows.map((r) => r[2]));
    const users = await get("users", { filters: [{ column: "last_seen_at", op: "gte", value: "2020-01-01" }], page: 2 });
    expect((await rows(users.sql)).map((r) => r[0])).toEqual(users.rows.map((r) => r[0]));
  });

  it("treats hostile input as data", async () => {
    const evil = "x'; DROP TABLE products; -- \\";
    expect((await get("products", { search: evil, filters: [{ column: "name", op: "eq", value: evil }] })).rows).toHaveLength(0);
    await expect(get("products", { sort: [{ column: "price; DROP TABLE x", desc: false }] })).rejects.toMatchObject({ code: "invalid" });
    // SQLite would quietly find that no number equals "abc", and that all of them are smaller.
    await expect(get("products", { filters: [{ column: "price", op: "lt", value: "abc" }] })).rejects.toMatchObject({ code: "query" });
    for (const value of ["abc", "2025-02-30", "2025-01-01 25:00", "31/01/2025", "now"]) await expect(get("orders", { filters: [{ column: "placed_at", op: "gte", value }] }), value).rejects.toMatchObject({ code: "query" });
  });

  it("opens one row and exports everything", async () => {
    const t = table("orders");
    expect((await adapter.row(t, { id: "42" })).row?.[0]).toBe("42");
    expect((await adapter.row(t, { id: "999999" })).row).toBeNull();
    expect((await adapter.row(table("carriers"), { id: "1" })).row?.[3]).toBe("0x89504e470d0a1a0a");
    let n = 0;
    const seen = new Set<string>();
    for await (const batch of adapter.stream(t, exportRequest.parse({ schema: "main", table: "orders", format: "csv", columns: ["id", "status"] }), never)) {
      expect(batch.columns.map((c) => c.name)).toEqual(["id", "status"]);
      n += batch.rows.length;
      for (const r of batch.rows) seen.add(r[0]!);
    }
    expect([n, seen.size]).toEqual([16_000, 16_000]);
    // Walking away early must release the session, every time.
    for (let i = 0; i < 6; i++) for await (const _ of adapter.stream(t, exportRequest.parse({ schema: "main", table: "orders", format: "csv" }), never)) break;
    expect((await adapter.probe()).state).toBe("connected");
  });
});

describe("SQL", () => {
  it("runs queries with a row limit and typed columns", async () => {
    const r = await adapter.execute(ask("SELECT o.id, o.id AS id, total, status, placed_at, is_active, settings, 'x?' AS mark, NULL AS absent, 1.5 AS part, date('now') AS today FROM orders o JOIN accounts a ON a.id = o.account_id ORDER BY o.id -- note", { limit: 10 }), never);
    expect(r.rows).toHaveLength(10);
    expect(r).toMatchObject({ limited: true, command: "SELECT", affected: null });
    expect(r.columns.map((c) => c.family)).toEqual(["number", "number", "number", "text", "datetime", "boolean", "json", "text", "other", "number", "datetime"]);
    expect(r.columns[0]).toEqual({ name: "id", type: "INTEGER", family: "number" });
    expect(r.rows[0][5]).toMatch(/^(true|false)$/);
    expect(await adapter.execute(ask("SELECT id FROM orders LIMIT 7", { limit: 100 }), never)).toMatchObject({ limited: false, rows: { length: 7 } });
    expect(await adapter.execute(ask("SELECT id FROM orders LIMIT 100", { limit: 100 }), never)).toMatchObject({ limited: false, rows: { length: 100 } });
    expect(await rows("SELECT 9007199254740993 AS big, 1.10, 2.0, x'00ff', 1e400")).toEqual([["9007199254740993", "1.1", "2.0", "0x00ff", "Inf"]]);
    expect(await rows("SELECT name FROM products_search WHERE products_search MATCH 'lighthouse' LIMIT 1")).toHaveLength(1);
    for (const sql of ["VALUES (1), (2)", "WITH a AS (SELECT 1 AS n) SELECT n FROM a", "PRAGMA table_info(orders)", "PRAGMA table_list", "PRAGMA foreign_key_check", "SELECT * FROM pragma_index_list('orders')", "EXPLAIN SELECT 1"]) expect(Array.isArray(await rows(sql)), sql).toBe(true);
  });

  it("draws a query plan as a tree", async () => {
    const plan = await adapter.execute(ask("EXPLAIN QUERY PLAN SELECT a.name FROM orders o JOIN accounts a ON a.id = o.account_id WHERE a.id IN (SELECT account_id FROM addresses WHERE city LIKE 'P%')"), never);
    expect(isTextPlan(plan)).toBe(true);
    const text = plan.rows.map((r) => r[0]);
    expect(text.some((l) => /^SCAN |^SEARCH /.test(l!))).toBe(true);
    expect(text.some((l) => /^ {2}-> SCAN addresses/.test(l!))).toBe(true);
  });

  it("points at the failing text", async () => {
    const fails = (sql: string, extra: object) => expect(adapter.execute(ask(sql), never), sql).rejects.toMatchObject({ code: "query", ...extra });
    await fails("SELECT id,\n  nope\nFROM orders", { message: "No such column: nope", extra: { sql: { line: 2, column: 3 } } });
    await fails("SELECT id\nFROM orders\nWHER id = 1", { message: "Syntax error near “id”.", extra: { sql: { position: null } } });
    await fails("SELECT id\nFROM orders\nWHERE total ==> 1", { message: "Syntax error near “>”.", extra: { sql: { line: 3, column: 15 } } });
    await fails("SELECT id FROM", { message: "Syntax error: the statement ends too early." });
    await fails("SELECT * FROM missing_table", { extra: { sql: { line: 1, column: 15 } } });
    await fails("SELECT o.nope FROM orders o", { extra: { sql: { column: 8 } } });
    await fails('SELECT * FROM orders WHERE status = "paid"', { extra: { sql: { hint: expect.stringContaining("single quotes") } } });
    await fails("SELECT * FROM orders WHERE id = ?", { message: expect.stringContaining("placeholder") });
    await fails("-- nothing", { message: "There is no statement to run." });
  });
});

describe("odd files", () => {
  it("handles awkward names, loose types and exact numbers", async () => {
    server.make("odd.db", `
      CREATE TABLE "Mixed.Case ""Table""" ("Select" TEXT PRIMARY KEY, [two words] INT, \`tick\` , "a?b" BLOB);
      INSERT INTO "Mixed.Case ""Table""" VALUES ('a''b', 1, 'loose', x'00ff'), ('100%_|', 'not a number', 2.5, 'text here'), (NULL, NULL, NULL, NULL);
      CREATE TABLE big (id INTEGER PRIMARY KEY, n INTEGER); INSERT INTO big VALUES (9007199254740993, 1), (-9223372036854775808, 2), (9223372036854775807, 3);
      CREATE TABLE keys (id BLOB PRIMARY KEY, label TEXT) WITHOUT ROWID; INSERT INTO keys VALUES (x'6ccd', 'one'), (x'7d', 'two');
      CREATE TABLE rowid (rowid TEXT, oid TEXT, _rowid_ TEXT); INSERT INTO rowid VALUES ('a', 'b', 'c');
      CREATE TABLE "end" ("end" INTEGER, "begin" INTEGER CHECK ("begin" > 0 AND "end" IS NOT NULL));
      CREATE TABLE orphan (id INTEGER PRIMARY KEY, a INTEGER REFERENCES gone (id), b INTEGER REFERENCES BIG);
      CREATE VIEW broken AS SELECT * FROM vanished;
      CREATE VIEW "odd view" AS SELECT "Select" AS s, count(*) AS n FROM "Mixed.Case ""Table""" GROUP BY 1;
      CREATE TABLE nothing_yet (id INTEGER PRIMARY KEY, made_at INTEGER);`,
    (db) => {
      // A virtual table from an extension that isn't here.
      db.unsafeMode(true);
      db.pragma("writable_schema = ON");
      db.exec(`INSERT INTO sqlite_schema (type, name, tbl_name, rootpage, sql) VALUES ('table', 'places', 'places', 0, 'CREATE VIRTUAL TABLE places USING spatial_thing(x)')`);
    });
    const other = await server.open("odd.db"), odd = await other.introspect();
    const name = 'Mixed.Case "Table"', open = (t: string, o: object = {}) => other.browse(table(t, odd), browseRequest.parse({ schema: "main", table: t, ...o }));
    expect(table(name, odd)).toMatchObject({ id: 'main.Mixed\\.Case "Table"', primaryKey: ["Select"], rowEstimate: 3 });
    expect(table(name, odd).columns.map((c) => [c.name, c.type, c.nullable])).toEqual([["Select", "TEXT", true], ["two words", "INT", true], ["tick", "any", true], ["a?b", "BLOB", true]]);
    expect((await open(name, { sort: [{ column: "two words", desc: true }] })).rows[0]).toEqual(["100%_|", "not a number", "2.5", "text here"]);
    expect((await open(name, { filters: [{ column: "Select", op: "contains", value: "%_|" }] })).rows).toHaveLength(1);
    expect((await open(name, { filters: [{ column: "tick", op: "eq", value: "2.5" }] })).rows).toHaveLength(1);
    expect((await open(name, { search: "loose" })).rows).toHaveLength(1);
    expect((await other.row(table(name, odd), { Select: "a'b" })).row).toEqual(["a'b", "1", "loose", "0x00ff"]);
    expect((await open("big", { sort: [{ column: "id", desc: true }] })).rows.map((r) => r[0])).toEqual(["9223372036854775807", "9007199254740993", "-9223372036854775808"]);
    // As floating point this neighbour would match too.
    expect((await open("big", { filters: [{ column: "id", op: "eq", value: "9007199254740992" }] })).rows).toHaveLength(0);
    expect((await other.row(table("big", odd), { id: "9007199254740993" })).row).toEqual(["9007199254740993", "1"]);
    expect((await other.row(table("keys", odd), { id: "0x6ccd" })).row).toEqual(["0x6ccd", "one"]);
    expect((await open("keys", { page: 1, pageSize: 25 })).rows).toHaveLength(0);
    expect((await open("rowid")).rows).toEqual([["a", "b", "c"]]);
    expect(table("end", odd).constraints).toContainEqual(expect.objectContaining({ type: "check", definition: 'CHECK ("begin" > 0 AND "end" IS NOT NULL)' }));
    // A key to a table that doesn't exist is left out, and one without a column means the other table's key.
    expect(odd.relations).toMatchObject([{ source: "main.orphan", target: "main.big", sourceColumns: ["b"], targetColumns: ["id"] }]);
    expect(table("broken", odd)).toMatchObject({ kind: "view", columns: [] });
    expect(table("odd view", odd).columns.map((c) => c.family)).toEqual(["text", "number"]);
    expect(table("places", odd)).toMatchObject({ columns: [], rowEstimate: null });
    expect(column("nothing_yet", "made_at", odd).family).toBe("number");
    for (const t of odd.tables) await other.definition(t);
  });

  it("opens an empty file, and one with many tables", async () => {
    server.make("blank.db");
    expect(await (await server.open("blank.db")).introspect()).toMatchObject({ tables: [], relations: [], database: "blank.db" });
    server.make("many.db", "BEGIN;" + Array.from({ length: 400 }, (_, n) => `CREATE TABLE t${n} (id INTEGER PRIMARY KEY, a TEXT, b INTEGER REFERENCES t${Math.floor(n / 2)} (id)); CREATE INDEX i${n} ON t${n} (b);`).join("\n") + "COMMIT;");
    const started = performance.now(), many = await (await server.open("many.db")).introspect();
    expect([many.tables.length, many.relations.length]).toEqual([400, 400]);
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("estimates the size of a large table instead of counting it", async () => {
    server.make("large.db", "CREATE TABLE logs (id INTEGER PRIMARY KEY, v INTEGER); INSERT INTO logs WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 600000) SELECT i, i % 7 FROM n;");
    const large = await server.open("large.db"), s = await large.introspect();
    expect(table("logs", s).rowEstimate).toBe(600_000);
    const spec = { schema: "main", table: "logs" };
    expect(await large.count(table("logs", s), countRequest.parse(spec))).toEqual({ count: 600_000, exact: false });
    expect(await large.count(table("logs", s), countRequest.parse({ ...spec, filters: [{ column: "v", op: "eq", value: "3" }] }))).toMatchObject({ exact: true, count: 85_714 });
  });
});

describe("charts", () => {
  const draw = async (o: object) => {
    const spec = chartSpec.parse(o), t = snap.tables.find((x) => x.id === spec.table)!;
    expect(missing(spec, t), JSON.stringify(o)).toBeNull();
    const result = await adapter.execute(ask(chartSql(spec, t, "sqlite"), { limit: 5000 }), never);
    return shape(spec, result.columns, result.rows);
  };
  it("adds up to the same totals as plain SQL", async () => {
    const n = Number((await rows("SELECT count(*) FROM orders"))[0][0]);
    for (const bucket of BUCKETS) {
      const by = await draw({ type: "bar", table: "main.orders", x: "placed_at", bucket });
      if (by.kind !== "category") throw new Error("kind");
      if (bucket !== "hour") expect(total(by.series[0].values), bucket).toBe(n);
      expect(by.labels.length).toBeGreaterThan(1);
    }
    const weeks = await draw({ type: "line", table: "main.orders", x: "placed_at", bucket: "week" });
    if (weeks.kind === "category") for (const day of weeks.labels) expect(new Date(`${day}T00:00:00Z`).getUTCDay(), day).toBe(1);
    const pie = await draw({ type: "donut", table: "main.orders", x: "status" });
    if (pie.kind === "category") expect(total(pie.series[0].values)).toBe(n);
    const bins = await draw({ type: "histogram", table: "main.products", x: "price", bins: 20 });
    if (bins.kind === "bins") expect(total(bins.bins.map((b) => b.value))).toBe(380);
  });
  it("reads dates kept as counted seconds and milliseconds", async () => {
    for (const [t, x] of [["users", "last_seen_at"], ["page_events", "occurred_at"]]) {
      const data = await draw({ type: "area", table: `main.${t}`, x, bucket: "month" });
      if (data.kind !== "category") throw new Error("kind");
      expect(data.labels.at(-1)!.slice(0, 4), t).toBe(new Date().getUTCFullYear().toString());
      expect(total(data.series[0].values)).toBe(Number((await rows(`SELECT count(${x}) FROM ${t}`))[0][0]));
    }
  });
  it("draws every measure, groups and points", async () => {
    for (const agg of Object.keys(AGGREGATES) as Aggregate[]) expect((await draw({ type: "bar", table: "main.orders", x: "status", agg, y: agg === "count" ? null : "total" })).kind).toBe("category");
    const grouped = await draw({ type: "bar", table: "main.orders", x: "currency", group: "status" });
    if (grouped.kind === "category") expect(grouped.series.length).toBeGreaterThan(2);
    const points = await draw({ type: "scatter", table: "main.products", x: "weight_g", y: "price" });
    if (points.kind === "points") expect(points.series[0].points.length).toBe(380);
    expect((await draw({ type: "scatter", table: "main.users", x: "last_seen_at", y: "id" })).kind).toBe("points");
    expect((await draw({ type: "bar", table: "main.accounts", x: "is_active" }))).toMatchObject({ labels: expect.arrayContaining(["true", "false"]) });
    const ideas = suggestCharts(snap);
    expect(ideas.length).toBeGreaterThan(3);
    for (const { spec, title } of ideas) expect((await draw(spec)).kind, title).toBeTruthy();
  });
});

describe("schema designer", () => {
  const at = { x: 0, y: 0 };
  it("writes SQL that SQLite accepts, including cycles, odd names and existing tables", async () => {
    server.make("draft.db", "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL); INSERT INTO users (email) VALUES ('a@example.com');");
    const target = await server.open("draft.db"), live = await target.introspect();
    const users = importTable(table("users", live), at);
    let draft: Draft = { tables: [users], relations: [] };
    const team = { ...newTable(draft, "main", at, "sqlite"), name: "teams" };
    const member = { ...newTable(draft, "main", at, "sqlite"), name: "Team Members" };
    const code = { ...newTable(draft, "main", at, "sqlite"), name: "codes", columns: [newColumn({ name: "code", type: "TEXT", primary: true, nullable: false }), newColumn({ name: "part", type: "INTEGER", primary: true, nullable: false })] };
    member.columns.push(newColumn({ name: "order", type: "INTEGER", nullable: false, default: "0" }), newColumn({ name: "badge", type: "TEXT", unique: true }), newColumn({ name: "due", type: "DATE", default: "date('now', '7 days')" }));
    users.columns.push(newColumn({ name: "nick", type: "VARCHAR(40)", unique: true }), newColumn({ name: "level", type: "INTEGER", nullable: false, default: "1" }));
    draft.tables.push(team, member, code);
    draft = addReference(draft, member.id, team.id);
    draft = addReference(draft, member.id, users.id);
    draft = addReference(draft, team.id, member.id);
    draft = addReference(draft, users.id, team.id);
    draft = addReference(draft, team.id, team.id);
    draft.relations[0].onDelete = "CASCADE";
    expect(checkDraft(draft, live)).toEqual([]);
    const sql = draftSql(draft, live), statements = splitStatements(sql, "sqlite");
    expect(sql).not.toContain("CREATE TABLE users");
    for (const s of statements) await target.execute(ask(s.text, { mode: "write", confirmed: true }), never);
    const next = await target.introspect();
    expect(next.relations).toHaveLength(5);
    expect(next.relations.every((r) => r.indexed)).toBe(true);
    expect(next.relations.find((r) => r.target === "main.teams" && r.source === "main.Team Members")?.onDelete).toBe("CASCADE");
    expect(table("users", next).indexes.filter((i) => i.unique).map((i) => i.columns)).toEqual([["nick"]]);
    expect(table("codes", next)).toMatchObject({ primaryKey: ["code", "part"] });
    expect(column("codes", "code", next).nullable).toBe(false);
    expect(column("Team Members", "id", next).identity).toBe(true);
    // Nothing left to do: the draft is now what's there.
    expect(checkDraft(draft, next).map((p) => p.text).join()).toContain("teams already exists");
  });

  it("says what SQLite can't do before any SQL is written", async () => {
    const orders = importTable(table("orders"), at), accounts = importTable(table("accounts"), at);
    orders.columns.push(newColumn({ name: "seen", type: "DATETIME", default: "CURRENT_TIMESTAMP" }), newColumn({ name: "NOTES", type: "TEXT" }), newColumn({ name: "rule", type: "TEXT NOT; NULL" }));
    let draft: Draft = { tables: [orders, accounts, { ...newTable({ tables: [], relations: [] }, "app", at, "sqlite"), name: "sqlite_mine" }, { ...newTable({ tables: [], relations: [] }, "main", at, "sqlite"), name: "Users" }, { ...newTable({ tables: [], relations: [] }, "main", at, "sqlite"), name: "orders_account_idx" }], relations: [] };
    draft = addReference(draft, orders.id, accounts.id);
    draft.tables[0].columns.at(-1)!.nullable = false;
    draft.relations.push({ id: "x", source: orders.id, sourceColumn: orders.columns.find((c) => c.name === "notes")!.id, target: accounts.id, targetColumn: accounts.columns[0].id, onDelete: "NO ACTION" });
    const text = checkDraft(draft, snap).map((p) => p.text).join("\n");
    for (const part of ["CURRENT_TIMESTAMP has to be worked out", "two columns named NOTES", "rule needs a valid type", "start with sqlite_", "schema main", "Users already exists", "An index is already named orders_account_idx", "has to start out empty", "can't add a foreign key to it"]) expect(text).toContain(part);
  });
});
