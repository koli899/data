import net from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AdapterFactory, ConnectionSecrets, DatabaseAdapter } from "@/server/adapters/types";
import { atLeast } from "@/server/adapters/mysql/flavor";
import { browseRequest, countRequest, exportRequest } from "@/shared/browse";
import { AGGREGATES, BUCKETS, chartSpec, chartSql, missing, shape, suggestCharts, type Aggregate } from "@/shared/chart";
import { addReference, checkDraft, draftSql, importTable, newColumn, newTable, type Draft } from "@/shared/design";
import { findIssues, indexSnapshot } from "@/shared/derive";
import type { DatabaseSnapshot } from "@/shared/metadata";
import { isTextPlan, queryRequest } from "@/shared/query";
import { splitStatements } from "@/shared/sql";

const never = new AbortController().signal;
const ask = (sql: string, extra = {}) => queryRequest.parse({ runId: crypto.randomUUID(), sql, ...extra });
const total = (values: (number | null)[]) => values.reduce<number>((n, v) => n + (v ?? 0), 0);

export type TestServer = { reader: ConnectionSecrets; admin: ConnectionSecrets; up: boolean };

/** The two users of sample/mysql/dev-roles.sql, and whether the server is there. */
export async function testServer(service: string, port: number): Promise<TestServer> {
  const reader: ConnectionSecrets = { host: "localhost", port, database: "tidewater", username: "quarry_reader", password: "reader-password", sslMode: "prefer", sslCa: null };
  const up = await new Promise<boolean>((resolve) => {
    const s = net.connect(port, "127.0.0.1", () => { s.end(); resolve(true); });
    s.on("error", () => resolve(false));
  });
  if (!up) console.warn(`Skipping ${service} tests. Start the server with: docker compose up -d ${service}`);
  return { reader, admin: { ...reader, username: "quarry_admin", password: "admin-password" }, up };
}

/** What MySQL and MariaDB must both do, with the few answers that differ side by side. */
export function mysqlSuite(engine: "mysql" | "mariadb", create: AdapterFactory, { reader, admin, up }: TestServer) {
const maria = engine === "mariadb";
const probe = async (over: Partial<ConnectionSecrets>) => {
  const adapter = await create({ ...reader, ...over });
  try { return await adapter.probe(); } finally { await adapter.close(); }
};

describe.runIf(up)(maria ? "MariaDB" : "MySQL", () => {
  let adapter: DatabaseAdapter;
  let snap: DatabaseSnapshot;
  const table = (id: string) => snap.tables.find((t) => t.id === id)!;
  const newer = (major: number, minor: number, patch = 0) => atLeast(snap.version, [major, minor, patch]);
  const rows = async (sql: string, extra = {}) => (await adapter.execute(ask(sql, extra), never)).rows;
  beforeAll(async () => {
    adapter = await create(reader);
    snap = await adapter.introspect();
  }, 60_000);
  afterAll(() => adapter?.close());

  describe("connecting", () => {
    it("gives requests that arrive together the same answer", async () => {
      const together = async (password: string) => {
        const fresh = await create({ ...reader, password });
        try { return await Promise.all(Array.from({ length: 8 }, (_, n) => fresh.execute(ask(`SELECT ${n}`), never).then((r) => r.rows[0][0], (e) => e.state))); } finally { await fresh.close(); }
      };
      expect(await together(reader.password)).toEqual(["0", "1", "2", "3", "4", "5", "6", "7"]);
      expect(await together("wrong")).toEqual(Array(8).fill("auth_failed"));
    });

    it("connects, encrypted, and knows what the user may do", async () => {
      // MariaDB comes without a certificate before 11.4, and "prefer" then goes on without one.
      const tls = !maria || newer(11, 4);
      expect(await probe({})).toMatchObject({ state: "connected", version: expect.stringMatching(/^\d+\.\d+\.\d+$/), encrypted: tls, canWrite: false });
      expect(await probe(admin)).toMatchObject({ canWrite: true });
      expect(await probe({ sslMode: "require" })).toMatchObject(tls ? { encrypted: true } : { state: "ssl_error" });
      expect(await probe({ sslMode: "disable" })).toMatchObject({ state: "connected", encrypted: false });
    });

    it("names each connection failure", async () => {
      expect(await probe({ password: "wrong" })).toMatchObject({ state: "auth_failed" });
      expect(await probe({ username: "nobody" })).toMatchObject({ state: "auth_failed" });
      expect(await probe({ ...admin, database: "nope" })).toMatchObject({ state: "database_missing" });
      // The server doesn't tell a restricted user whether the database exists.
      expect(await probe({ database: "nope" })).toMatchObject({ state: "auth_failed" });
      expect(await probe({ port: 1 })).toMatchObject({ state: "refused" });
      expect(await probe({ sslMode: "verify-full" })).toMatchObject({ state: "ssl_error" });
      await expect(create({ ...reader, host: "no-such-host.invalid" })).rejects.toMatchObject({ state: "host_not_found" });
      for (const over of [{ password: "wrong" }, { database: "nope" }]) expect((await probe(over)).message).not.toMatch(/quarry_reader|wrong|\d+\.\d+\.\d+\.\d+/);
    });

    it("times out on a server that accepts but never answers", async () => {
      const server = net.createServer(() => {}).listen(0, "127.0.0.1");
      await new Promise((r) => server.once("listening", r));
      expect(await probe({ host: "127.0.0.1", port: (server.address() as net.AddressInfo).port })).toMatchObject({ state: "timeout" });
      server.close();
    }, 15_000);
  });

  describe("schema", () => {
    it("shows the database and the ones tied to it", () => {
      expect(snap).toMatchObject({ engine, database: "tidewater", isReplica: false });
      expect(snap.schemas.map((s) => s.name)).toEqual(["tidewater", "tidewater_logistics"]);
      expect(snap.siblings.map((s) => s.name)).toEqual(expect.arrayContaining(["archive", "Odd Names", "tidewater"]));
      expect(snap.siblings.map((s) => s.name)).not.toContain("mysql");
      expect(snap.sizeBytes).toBeGreaterThan(1_000_000);
    });

    it("describes tables, columns and keys", () => {
      const orders = table("tidewater.orders"), column = (t: string, c: string) => table(t).columns.find((x) => x.name === c)!;
      expect(orders).toMatchObject({ kind: "table", primaryKey: ["id"] });
      expect(Math.abs(orders.rowEstimate! - 16_000)).toBeLessThan(1_600);
      expect(column("tidewater.orders", "id")).toMatchObject({ type: "bigint unsigned", family: "number", identity: true, nullable: false });
      expect(column("tidewater.orders", "status")).toMatchObject({ family: "enum", default: "'draft'", enumValues: ["draft", "placed", "paid", "shipped", "delivered", "cancelled"] });
      expect(column("tidewater.orders", "total")).toMatchObject({ type: "decimal(12,2)", family: "number", default: "0.00" });
      expect(column("tidewater.accounts", "is_active")).toMatchObject({ family: "boolean", default: "1" });
      expect(column("tidewater.accounts", "settings")).toMatchObject({ family: "json", default: maria ? "json_object()" : "(json_object())" });
      expect(column("tidewater.accounts", "updated_at").default).toBe(maria ? "current_timestamp() ON UPDATE current_timestamp()" : "CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP");
      expect(column("tidewater.products", "price_per_kg")).toMatchObject({ generated: "stored", default: null });
      expect(column("tidewater.user_profiles", "channels").family).toBe("array");
      expect(column("tidewater.producers", "partner_since")).toMatchObject({ type: "year", family: "number" });
      expect(table("tidewater.accounts").comment).toBe("A business that buys from us");
      expect(table("tidewater.accounts").constraints.find((c) => c.type === "check")).toMatchObject({ columns: ["credit_limit"], definition: "CHECK (`credit_limit` >= 0)" });
      if (!maria) expect(table("tidewater.users").indexes.find((i) => i.name === "users_name_idx")?.columns).toEqual(["(lower(`full_name`))"]);
      expect(table("tidewater.products").indexes.find((i) => i.name === "products_text_idx")).toMatchObject({ method: "fulltext", definition: "CREATE FULLTEXT INDEX products_text_idx ON tidewater.products (name, description)" });
      if (!maria || newer(10, 8)) expect(table("tidewater.products").indexes.find((i) => i.name === "products_created_idx")?.definition).toContain("created_at DESC");
      expect(table("tidewater.daily_revenue")).toMatchObject({ kind: "view", rowEstimate: null });
    });

    it("draws relationships from real keys, across databases too", () => {
      const rel = (n: string) => snap.relations.find((r) => r.name === n)!;
      expect(rel("user_profiles_user_fk").cardinality).toBe("one-to-one");
      expect(rel("payments_order_fk").cardinality).toBe("one-to-one");
      expect(rel("orders_account_fk")).toMatchObject({ cardinality: "one-to-many", optional: false, source: "tidewater.orders", target: "tidewater.accounts", indexed: true });
      expect(rel("orders_placed_by_fk")).toMatchObject({ optional: true, onDelete: "SET NULL" });
      expect(rel("accounts_parent_fk")).toMatchObject({ source: "tidewater.accounts", target: "tidewater.accounts" });
      expect(rel("shipments_order_fk")).toMatchObject({ source: "tidewater_logistics.shipments", target: "tidewater.orders", onDelete: "CASCADE" });
      expect(table("tidewater.product_tags").junction).toBe(true);
      expect(table("tidewater.order_items").junction).toBe(false);
      expect(snap.dependencies).toContainEqual({ source: "tidewater.daily_revenue", target: "tidewater.orders" });
      const issues = Object.fromEntries(findIssues(snap).map((f) => [f.id, f.items.map((i) => i.tableId)]));
      expect(issues["no-pk"]).toEqual(["tidewater.page_events"]);
      expect(issues.isolated).toContain("tidewater.exchange_rates");
      expect(indexSnapshot(snap).neighbours.get("tidewater.payments")).toEqual(new Set(["tidewater.orders"]));
    });

    it("prints the SQL behind tables and views", async () => {
      expect(await adapter.definition(table("tidewater.orders"))).toMatch(/^CREATE TABLE `orders` \([\s\S]*AUTO_INCREMENT[\s\S]*;$/);
      expect(await adapter.definition(table("tidewater.daily_revenue"))).toMatch(/^select [\s\S]*\nfrom [\s\S]*\nwhere [\s\S]*;$/);
      await expect(adapter.definition(table("tidewater_logistics.low_stock"))).rejects.toMatchObject({ code: "forbidden", message: expect.stringContaining("SHOW VIEW") });
    });
  });

  describe("records", () => {
    const get = (id: string, o: object = {}) => {
      const t = table(id);
      return adapter.browse(t, browseRequest.parse({ schema: t.schema, table: t.name, pageSize: 50, ...o }));
    };
    const at = (id: string, c: string) => table(id).columns.findIndex((x) => x.name === c);

    it("pages by key and by offset to the same rows", async () => {
      for (const id of ["tidewater.orders", "tidewater.order_items", "tidewater.exchange_rates"]) {
        const first = await get(id), pk = table(id).primaryKey.map((k) => first.rows[49][at(id, k)]!);
        expect(first).toMatchObject({ hasMore: true });
        expect((await get(id, { page: 1, after: pk })).rows).toEqual((await get(id, { page: 1 })).rows);
      }
      expect(await get("tidewater.orders", { page: 319 })).toMatchObject({ hasMore: false });
    });

    it("sorts, filters and searches", async () => {
      const id = "tidewater.products", all = (o: object) => get(id, { pageSize: 500, ...o });
      const col = async (name: string, o: object) => (await all(o)).rows.map((r) => r[at(id, name)]);
      const prices = (await col("price", { sort: [{ column: "price", desc: true }] })).map(Number);
      expect(prices).toHaveLength(380);
      expect(prices).toEqual([...prices].sort((a, b) => b - a));
      const heavy = await all({ filters: [{ column: "weight_g", op: "eq", value: "500" }, { column: "price", op: "gte", value: "20" }] });
      expect(heavy.rows.length).toBeGreaterThan(0);
      expect(heavy.rows.every((r) => r[at(id, "weight_g")] === "500" && Number(r[at(id, "price")]) >= 20)).toBe(true);
      expect(new Set(await col("description", { filters: [{ column: "description", op: "null" }] }))).toEqual(new Set([null]));
      expect(new Set(await col("weight_g", { filters: [{ column: "weight_g", op: "in", value: "250, 1000" }] }))).toEqual(new Set(["250", "1000"]));
      expect(new Set(await col("is_published", { filters: [{ column: "is_published", op: "eq", value: "false" }] }))).toEqual(new Set(["false"]));
      // Rows without a value are kept: they don't equal it either.
      expect(new Set(await col("lot_id", { filters: [{ column: "lot_id", op: "neq", value: "7" }] })).has(null)).toBe(true);
      const found = await all({ search: "LIGHTHOUSE" });
      expect(found.rows.length).toBeGreaterThan(0);
      expect(await adapter.count(table(id), countRequest.parse({ schema: "tidewater", table: "products", search: "LIGHTHOUSE" }))).toEqual({ count: found.rows.length, exact: true });
      expect((await all({ filters: [{ column: "name", op: "contains", value: "%" }] })).rows).toHaveLength(0);
      expect((await get("tidewater.orders", { filters: [{ column: "placed_at", op: "gte", value: "2030-01-01" }] })).rows).toHaveLength(0);
      const day = (await rows("SELECT DATE(MAX(placed_at)) FROM orders"))[0][0]!;
      const recent = await adapter.count(table("tidewater.orders"), countRequest.parse({ schema: "tidewater", table: "orders", filters: [{ column: "placed_at", op: "gte", value: day }] }));
      expect(recent.count).toBe(Number((await rows(`SELECT COUNT(*) FROM orders WHERE placed_at >= '${day}'`))[0][0]));
      expect(recent.count).toBeGreaterThan(0);
      expect((await get("tidewater.accounts", { filters: [{ column: "settings", op: "contains", value: "DARK" }] })).rows.length).toBeGreaterThan(0);
    });

    it("shows SQL that finds the same rows", async () => {
      const filters = [{ column: "name", op: "contains", value: "tide" }, { column: "price", op: "gt", value: "12.5" }, { column: "is_published", op: "eq", value: "true" }, { column: "lot_id", op: "neq", value: "3" }];
      const seen = await get("tidewater.products", { filters, sort: [{ column: "sku", desc: true }] });
      expect(seen.rows.length).toBeGreaterThan(3);
      expect(seen.sql).not.toContain("?");
      expect((await rows(seen.sql.replace(/;$/, ""))).map((r) => r[2])).toEqual(seen.rows.map((r) => r[2]));
    });

    it("treats hostile input as data", async () => {
      const evil = "x'; DROP TABLE tidewater.products; -- \\";
      expect((await get("tidewater.products", { search: evil, filters: [{ column: "name", op: "eq", value: evil }] })).rows).toHaveLength(0);
      await expect(get("tidewater.products", { sort: [{ column: "price; DROP TABLE x", desc: false }] })).rejects.toMatchObject({ code: "invalid" });
      // MySQL would quietly read "abc" as zero.
      await expect(get("tidewater.products", { filters: [{ column: "price", op: "eq", value: "abc" }] })).rejects.toMatchObject({ code: "query" });
      for (const value of ["abc", "2025-02-30", "2025-01-01 25:00", "31/01/2025"]) await expect(get("tidewater.orders", { filters: [{ column: "placed_at", op: "gte", value }] }), value).rejects.toMatchObject({ code: "query" });
    });

    it("opens one row and exports everything", async () => {
      const t = table("tidewater.orders");
      expect((await adapter.row(t, { id: "42" })).row?.[0]).toBe("42");
      let count = 0;
      const seen = new Set<string>();
      for await (const batch of adapter.stream(t, exportRequest.parse({ schema: t.schema, table: t.name, format: "csv", columns: ["id", "status"] }), never)) {
        expect(batch.columns.map((c) => c.name)).toEqual(["id", "status"]);
        count += batch.rows.length;
        for (const r of batch.rows) seen.add(r[0]!);
      }
      expect([count, seen.size]).toEqual([16_000, 16_000]);
      // Walking away early must release the session, every time.
      for (let i = 0; i < 6; i++) for await (const _ of adapter.stream(t, exportRequest.parse({ schema: t.schema, table: t.name, format: "csv" }), never)) break;
      expect((await adapter.probe()).state).toBe("connected");
    });

    it("handles awkward names, partitions, exact numbers and bytes", async () => {
      const other = await create({ ...reader, database: "Odd Names" });
      try {
        const odd = await other.introspect(), by = (n: string) => odd.tables.find((t) => t.name === n)!;
        expect(odd.schemas.map((s) => s.name)).toEqual(["Odd Names"]);
        const open = (name: string, o: object = {}) => other.browse(by(name), browseRequest.parse({ schema: "Odd Names", table: name, ...o }));
        const mixed = "Mixed.Case `Table`";
        expect(by(mixed).id).toBe("Odd Names.Mixed\\.Case `Table`");
        expect((await open(mixed, { sort: [{ column: "Select", desc: true }] })).rows[0][0]).toBe("pipe|percent%");
        expect((await open(mixed, { filters: [{ column: "user", op: "contains", value: "%_X\\" }] })).rows).toHaveLength(1);
        expect((await open(mixed, { filters: [{ column: "user", op: "contains", value: "|percent%" }] })).rows).toHaveLength(1);
        expect((await other.row(by(mixed), { user: "a'b" })).row).toEqual(["a'b", "1", '{"k": "v"}']);
        expect(by("measurements")).toMatchObject({ kind: "partitioned", partitions: 2 });
        const big = await open("big_numbers");
        expect(big.rows).toContainEqual(["18446744073709551615", "0.1234567890123456789012345678", "0.1", "2730", "true"]);
        // As floating point this neighbour would match too.
        expect((await open("big_numbers", { filters: [{ column: "id", op: "eq", value: "9007199254740992" }] })).rows).toHaveLength(0);
        expect((await open("big_numbers", { filters: [{ column: "approx", op: "eq", value: "0.1" }] })).rows).toHaveLength(1);
        const devices = await open("devices", { sort: [{ column: "label", desc: false }] });
        expect(devices.rows[0]).toEqual(["0x6ccd780cbaba102695645b8c656024db", "Roaster", expect.stringMatching(/^0x(00ff)+/), "true"]);
        expect(devices.rows[1][3]).toBe("2");
        expect(devices.truncated).toEqual(["0:2"]);
        expect((await other.row(by("devices"), { id: devices.rows[1][0]! })).row?.[1]).toBe("Scale");
        expect((await open("devices", { filters: [{ column: "id", op: "eq", value: "6ccd780c-baba-1026-9564-5b8c656024db" }] })).rows).toHaveLength(1);
        const raw = await other.execute(ask("SELECT * FROM `Odd Names`.big_numbers ORDER BY id DESC LIMIT 1"), never);
        expect(raw.rows).toEqual([["18446744073709551615", "0.1234567890123456789012345678", "0.1", "2730", "true"]]);
      } finally {
        await other.close();
      }
    });
  });

  describe("SQL", () => {
    it("runs queries with a row limit and typed columns", async () => {
      const r = await adapter.execute(ask("SELECT o.id, o.id AS id, total, status, placed_at, is_active, settings, 'x?' AS mark, NULL AS nothing FROM orders o JOIN accounts a ON a.id = o.account_id ORDER BY o.id -- note", { limit: 10 }), never);
      expect(r.rows).toHaveLength(10);
      expect(r).toMatchObject({ limited: true, command: "SELECT", affected: null });
      expect(r.columns.map((c) => c.family)).toEqual(["number", "number", "number", "enum", "datetime", "boolean", "json", "text", "other"]);
      expect(r.columns[0]).toEqual({ name: "id", type: "bigint unsigned", family: "number" });
      expect(r.rows[0][5]).toMatch(/^(true|false)$/);
      expect(r.rows[0][7]).toBe("x?");
      // A LIMIT in the query itself can be larger than what the page asked for.
      expect(await adapter.execute(ask("SELECT id FROM orders LIMIT 5000", { limit: 100 }), never)).toMatchObject({ limited: true, rows: { length: 100 } });
      expect(await adapter.execute(ask("SELECT id FROM orders LIMIT 7", { limit: 100 }), never)).toMatchObject({ limited: false, rows: { length: 7 } });
      expect(await rows("SELECT 9007199254740993 AS big, 1.10 AS exact_value")).toEqual([["9007199254740993", "1.10"]]);
      for (const sql of ["EXPLAIN SELECT 1", "SHOW TABLES", "DESCRIBE orders", "SHOW VARIABLES LIKE 'version'", "WITH a AS (SELECT 1 AS n) SELECT n FROM a"]) expect((await rows(sql)).length, sql).toBeGreaterThan(0);
      // MySQL learned TABLE in 8.0.19, and MariaDB hasn't.
      if (!maria && newer(8, 0, 19)) expect((await rows("TABLE tags")).length).toBeGreaterThan(0);
      expect(await rows("SELECT ST_AsText(location) FROM tidewater_logistics.warehouses WHERE code = 'RTM-1'")).toEqual([["POINT(4.48 51.92)"]]);
    });

    it("explains a query as a table, or as text when asked", async () => {
      const plan = (sql: string) => adapter.execute(ask(sql), never);
      const table = await plan("EXPLAIN SELECT a.name FROM orders o JOIN accounts a ON a.id = o.account_id");
      expect([isTextPlan(table), table.columns.length > 5, table.rows.length]).toEqual([false, true, 2]);
      expect(isTextPlan(await plan(maria ? "ANALYZE FORMAT=JSON SELECT 1" : "EXPLAIN FORMAT=TREE SELECT 1"))).toBe(true);
    });

    it("points at the failing text and keeps private details out", async () => {
      const fails = (sql: string, extra: object) => expect(adapter.execute(ask(sql), never), sql).rejects.toMatchObject({ code: "query", ...extra });
      await fails("SELECT id,\n  nope\nFROM orders", { extra: { sql: { line: 2, column: 3, sqlState: "42S22" } } });
      await fails("SELECT id\nFROM orders\nWHER id = 1", { message: "Syntax error near “id = 1”.", extra: { sql: { line: 3, column: 6 } } });
      await fails("SELECT id FROM", { message: "Syntax error: the statement ends too early." });
      await fails("SELECT * FROM missing_table", { extra: { sql: { line: 1, column: 15 } } });
      await fails("SELECT * FROM mysql.user", { message: expect.stringMatching(/^Permission denied: this user can't SELECT on table (`mysql`\.`user`|'user')\.$/) });
      // MariaDB picks any value unless its settings say otherwise.
      if (!maria) await fails("SELECT account_id, notes FROM orders GROUP BY account_id", { extra: { sql: { hint: expect.stringContaining("GROUP BY") } } });
      await fails("USE archive", { message: expect.stringContaining("USE has no effect") });
    });

    it("refuses every way of writing in read mode, even for a user who may write", async () => {
      const strong = await create(admin);
      const blocked = (sql: string) => expect(strong.execute(ask(sql), never), sql).rejects.toMatchObject({ code: expect.stringMatching(/write_blocked|query/) });
      try {
        await blocked("DELETE FROM orders");
        await blocked("SELECT 1; DELETE FROM orders");
        await blocked("COMMIT; DROP TABLE orders");
        await blocked("SET SESSION transaction_read_only = 0");
        await blocked("CREATE TABLE zz (a INT)");
        await blocked("WITH d AS (SELECT 1) DELETE FROM payments");
        await blocked("SELECT * FROM orders LIMIT 1 INTO OUTFILE '/tmp/quarry.txt'");
        await blocked("SELECT 1 /*!50000 INTO OUTFILE '/tmp/quarry.txt' */");
        await blocked("SELECT '\\'' , ' INTO OUTFILE '/tmp/quarry.txt");
        // A no-break space doesn't start a comment, and a control character does.
        await blocked("SELECT 1 --\u00a0 INTO @quarry FROM (SELECT 1 AS `\u00a0`) t");
        await blocked("SELECT 1 --\u0001 '\n INTO @quarry -- '");
        await blocked("SELECT id FROM orders WHERE id = 1 FOR UPDATE");
        await blocked("TABLE tags INTO @x");
        await blocked("LOAD DATA LOCAL INFILE '/etc/passwd' INTO TABLE tags");
        await blocked("CALL sys.create_synonym_db('tidewater', 'copy')");
        await blocked("LOCK TABLES orders WRITE");
        expect((await strong.count(table("tidewater.orders"), countRequest.parse({ schema: "tidewater", table: "orders" }))).count).toBe(16_000);
      } finally {
        await strong.close();
      }
    });

    it("writes only in write mode, and leaves no session state behind", async () => {
      const strong = await create({ ...admin, database: "archive" });
      const run = (sql: string, mode: "read" | "write" = "write") => strong.execute(ask(sql, { mode, confirmed: true }), never);
      try {
        await run("CREATE TABLE scratch (id INT PRIMARY KEY, note VARCHAR(20))");
        expect(await run("INSERT INTO scratch (id) VALUES (1), (2), (3), (4), (5)")).toMatchObject({ command: "INSERT", affected: 5 });
        expect(await run("UPDATE scratch SET note = 'x' WHERE id < 3")).toMatchObject({ command: "UPDATE", affected: 2 });
        for (let i = 0; i < 5; i++) await run(`SET SESSION sql_mode = 'ANSI_QUOTES', ${maria ? "max_statement_time = 0.01" : "max_execution_time = 1"}, @left = 1, NAMES latin1`);
        for (let i = 0; i < 5; i++) expect((await run("SELECT @left, \"text\", 'é', COUNT(*) FROM scratch", "read")).rows).toEqual([[null, "text", "é", "5"]]);
        await expect(run("DELETE FROM scratch", "read")).rejects.toMatchObject({ code: "write_blocked" });
        const script = "DELIMITER //\nCREATE PROCEDURE refill()\nBEGIN\n  IF 1 = 1 THEN INSERT INTO scratch VALUES (9, 'nine'); END IF;\n  SELECT COUNT(*) AS n FROM scratch;\nEND //\nDELIMITER ;\nCALL refill();";
        const parts = splitStatements(script, "mysql");
        expect(parts).toHaveLength(2);
        await run(parts[0].text);
        expect(await run(parts[1].text)).toMatchObject({ command: "CALL", rows: [["6"]] });
      } finally {
        await run("DROP PROCEDURE IF EXISTS refill");
        await run("DROP TABLE IF EXISTS scratch");
        await strong.close();
      }
    });

    it("stops slow queries and recovers", async () => {
      const slow = "SELECT COUNT(*) FROM orders a JOIN orders b JOIN orders c WHERE a.total + b.total + c.total < 0";
      const started = Date.now();
      await expect(adapter.execute(ask(slow, { timeoutMs: 1000 }), never)).rejects.toMatchObject({ code: "timeout" });
      // An interrupted SLEEP() claims to have succeeded.
      await expect(adapter.execute(ask("SELECT SLEEP(30)", { timeoutMs: 1000 }), never)).rejects.toMatchObject({ code: "timeout" });
      const abort = new AbortController();
      setTimeout(() => abort.abort(), 300);
      await expect(adapter.execute(ask(slow), abort.signal)).rejects.toMatchObject({ code: "cancelled" });
      expect(Date.now() - started).toBeLessThan(6_000);
      expect(await rows("SELECT 1")).toEqual([["1"]]);
      expect(await rows("SELECT COUNT(*) FROM information_schema.processlist WHERE info LIKE '%a.total + b.total%' AND info NOT LIKE '%processlist%'")).toEqual([["0"]]);
    }, 15_000);

    it("serves more requests than it has connections", async () => {
      const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => rows(`SELECT ${i}, SLEEP(0.02)`)));
      expect(answers.map((a) => a[0][0])).toEqual(Array.from({ length: 20 }, (_, i) => String(i)));
    });
  });

  describe("charts", () => {
    const chart = async (id: string, input: Record<string, unknown>) => {
      const spec = chartSpec.parse({ table: id, ...input });
      expect(missing(spec, table(id))).toBeNull();
      const result = await adapter.execute(ask(chartSql(spec, table(id), "mysql"), { source: "chart", limit: 5000 }), never);
      return shape(spec, result.columns, result.rows);
    };
    const categories = async (id: string, input: Record<string, unknown>) => {
      const c = await chart(id, input);
      if (c.kind !== "category") throw new Error("expected categories");
      return c;
    };
    const one = async (sql: string) => Number((await rows(sql))[0][0]);

    it("draws charts whose totals match the table", async () => {
      const revenue = await one("SELECT SUM(total) FROM orders");
      for (const bucket of BUCKETS.filter((b) => b !== "hour")) {
        const c = await categories("tidewater.orders", { type: "area", x: "placed_at", agg: "sum", y: "total", bucket });
        expect(c.time, bucket).toBe(true);
        expect(total(c.series[0].values), bucket).toBeCloseTo(revenue, 1);
      }
      const split = await categories("tidewater.orders", { type: "bar", x: "placed_at", group: "status" });
      expect(total(split.series.flatMap((s) => s.values))).toBe(16_000);
      expect(total((await categories("tidewater.orders", { type: "donut", x: "status" })).series[0].values)).toBe(16_000);
      expect((await categories("tidewater.orders", { type: "bar", x: "currency", group: "status", top: 2 })).labels.length).toBe(2);
      expect((await categories("tidewater.accounts", { type: "bar", x: "is_active" })).labels.sort()).toEqual(["false", "true"]);
    });

    it("finds the same weeks, medians and bins a person would", async () => {
      const weeks = await categories("tidewater.orders", { type: "bar", x: "placed_at", bucket: "week" });
      expect(new Set(weeks.labels.map((l) => new Date(`${l}T00:00:00Z`).getUTCDay()))).toEqual(new Set([1]));
      const values = (await rows("SELECT unit_price FROM order_items WHERE order_id % 4 = 1 AND line_no = 1", { limit: 5_000 })).map((r) => Number(r[0])).sort((a, b) => a - b);
      const middle = (values[Math.floor((values.length - 1) / 2)] + values[Math.ceil((values.length - 1) / 2)]) / 2;
      const spec = chartSpec.parse({ table: "tidewater.order_items", type: "bar", x: "line_no", agg: "median", y: "unit_price" });
      const sql = chartSql(spec, table("tidewater.order_items"), "mysql").replace("AS t\n", "AS t WHERE order_id % 4 = 1 AND line_no = 1\n");
      expect(Number((await rows(sql))[0][1])).toBeCloseTo(middle, 4);
      const bins = await chart("tidewater.orders", { type: "histogram", x: "total", bins: 20 });
      if (bins.kind !== "bins") throw new Error("expected bins");
      expect(bins.bins).toHaveLength(20);
      expect(total(bins.bins.map((b) => b.value))).toBe(16_000);
    });

    it("runs every aggregate, a scatter plot and all suggestions", async () => {
      for (const agg of Object.keys(AGGREGATES) as Aggregate[]) {
        await chart("tidewater.orders", { type: "bar", x: "status", agg, y: "total" });
        await chart("tidewater.orders", { type: "bar", x: "currency", group: "status", agg, y: "total" });
        await chart("tidewater.orders", { type: "line", x: "placed_at", group: "status", agg, y: "total" });
      }
      const points = await chart("tidewater.order_items", { type: "scatter", x: "quantity", y: "unit_price" });
      if (points.kind !== "points") throw new Error("expected points");
      expect(points.series[0].points.length).toBeGreaterThan(200);
      const ideas = suggestCharts(snap);
      expect(ideas.length).toBeGreaterThan(2);
      for (const idea of ideas) await chart(idea.spec.table, idea.spec);
    });
  });

  it("creates a designed schema for real", async () => {
    const strong = await create({ ...admin, database: "archive" });
    const run = (sql: string) => strong.execute(ask(sql, { mode: "write", confirmed: true }), never);
    try {
      const live = await strong.introspect();
      const home = newTable({ tables: [], relations: [] }, "archive", { x: 0, y: 0 }, "mysql");
      home.name = "folders";
      home.columns.push(newColumn({ name: "title", type: "varchar(120)", nullable: false, unique: true, default: "'it''s new'" }), newColumn({ name: "kind", type: "enum('a','b')", default: "'a'" }), newColumn({ name: "meta", type: "json", default: "'{}'" }), newColumn({ name: "token", type: "char(36)", default: "uuid()" }));
      const files = { ...newTable({ tables: [home], relations: [] }, "archive", { x: 0, y: 0 }, "mysql"), name: "order" };
      const draft: Draft = addReference({ tables: [home, files], relations: [] }, files.id, home.id);
      expect(checkDraft(draft, live)).toEqual([]);
      for (const s of splitStatements(draftSql(draft, live), "mysql")) await run(s.text);
      const after = await strong.introspect();
      expect(after.relations).toHaveLength(1);
      expect(after.relations[0]).toMatchObject({ source: "archive.order", sourceColumns: ["folder_id"], target: "archive.folders", indexed: true });
      expect(after.tables.find((t) => t.name === "folders")!.columns.find((c) => c.name === "id")).toMatchObject({ identity: true, type: "bigint unsigned" });
      // An existing table only gets what's new.
      const existing = importTable(after.tables.find((t) => t.name === "folders")!, { x: 0, y: 0 });
      existing.columns.push(newColumn({ name: "size", type: "int", nullable: false, default: "0" }));
      const [change, ...rest] = splitStatements(draftSql({ tables: [existing], relations: [] }, after), "mysql");
      expect(rest).toEqual([]);
      await run(change.text);
      expect((await strong.introspect()).tables.find((t) => t.name === "folders")!.columns.at(-1)).toMatchObject({ name: "size", default: "0" });
    } finally {
      await run("DROP TABLE IF EXISTS `order`");
      await run("DROP TABLE IF EXISTS folders");
      await strong.close();
    }
  });
});
}
