import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DatabaseAdapter } from "@/server/adapters/types";
import { browseRequest, countRequest, exportRequest } from "@/shared/browse";
import { findIssues, indexSnapshot } from "@/shared/derive";
import type { DatabaseSnapshot } from "@/shared/metadata";
import { AGGREGATES, chartSpec, chartSql, missing, shape, suggestCharts, type Aggregate } from "@/shared/chart";
import { queryRequest } from "@/shared/query";

const run = (sql: string, extra = {}) => queryRequest.parse({ runId: crypto.randomUUID(), sql, ...extra });
export const never = new AbortController().signal;

/** One contract, run against every way we can reach Postgres. */
export function adapterSuite(name: string, create: () => Promise<DatabaseAdapter>) {
  describe(name, () => {
    let adapter: DatabaseAdapter;
    let snap: DatabaseSnapshot;
    const table = (id: string) => snap.tables.find((t) => t.id === id)!;
    beforeAll(async () => {
      adapter = await create();
      snap = await adapter.introspect();
    }, 60_000);
    afterAll(() => adapter?.close());

    it("reports a working connection", async () => {
      expect(await adapter.probe()).toMatchObject({ state: "connected", version: expect.stringMatching(/^\d+/) });
    });

    it("describes tables, columns and keys", () => {
      const orders = table("sales.orders");
      expect(orders).toMatchObject({ kind: "table", primaryKey: ["id"], rowEstimate: 16000 });
      expect(orders.sizeBytes).toBeGreaterThan(100_000);
      expect(orders.columns.find((c) => c.name === "status")).toMatchObject({ family: "enum", nullable: false, enumValues: expect.arrayContaining(["paid"]) });
      expect(orders.columns.find((c) => c.name === "total")).toMatchObject({ type: "numeric(12,2)", family: "number", default: expect.stringMatching(/^'?0/) });
      expect(table("catalog.products").columns.find((c) => c.name === "price_per_kg")?.generated).toBe("stored");
      expect(table("catalog.producers").columns.find((c) => c.name === "certifications")?.family).toBe("array");
      expect(table("analytics.account_lifetime_value").kind).toBe("matview");
      expect(table("catalog.products").indexes.find((i) => i.name === "products_published_idx")?.predicate).toContain("is_published");
      expect(table("identity.accounts").constraints.some((c) => c.type === "check")).toBe(true);
    });

    it("derives cardinality from real uniqueness", () => {
      const rel = (n: string) => snap.relations.find((r) => r.name === n)!;
      expect(rel("user_profiles_user_id_fkey").cardinality).toBe("one-to-one");
      expect(rel("payments_order_id_fkey").cardinality).toBe("one-to-one");
      expect(rel("orders_account_id_fkey")).toMatchObject({ cardinality: "one-to-many", optional: false, source: "sales.orders", target: "identity.accounts" });
      expect(rel("orders_placed_by_fkey")).toMatchObject({ optional: true, onDelete: "SET NULL" });
      expect(rel("accounts_parent_account_id_fkey")).toMatchObject({ source: "identity.accounts", target: "identity.accounts" });
      expect(table("catalog.product_tags").junction).toBe(true);
      expect(table("identity.memberships").junction).toBe(true);
      expect(table("sales.order_items").junction).toBe(false);
    });

    const chart = async (id: string, input: Record<string, unknown>) => {
      const spec = chartSpec.parse({ table: id, ...input });
      expect(missing(spec, table(id))).toBeNull();
      const result = await adapter.execute(run(chartSql(spec, table(id)), { source: "chart", limit: 5000 }), never);
      return shape(spec, result.columns, result.rows);
    };
    const one = async (sql: string) => Number((await adapter.execute(run(sql), never)).rows[0][0]);
    const total = (values: (number | null)[]) => values.reduce<number>((n, v) => n + (v ?? 0), 0);

    it("draws charts whose totals match the table", async () => {
      const revenue = await one("select sum(total) from sales.orders");
      const orders = await one("select count(*) from sales.orders");
      const months = await chart("sales.orders", { type: "area", x: "placed_at", agg: "sum", y: "total" });
      if (months.kind !== "category") throw new Error("expected categories");
      expect(months.time).toBe(true);
      expect(total(months.series[0].values)).toBeCloseTo(revenue, 1);
      const split = await chart("sales.orders", { type: "bar", x: "placed_at", group: "status" });
      if (split.kind !== "category") throw new Error("expected categories");
      expect(total(split.series.flatMap((s) => s.values))).toBe(orders);
      const share = await chart("sales.orders", { type: "donut", x: "status" });
      if (share.kind !== "category") throw new Error("expected categories");
      expect(total(share.series[0].values)).toBe(orders);
      const pairs = await chart("sales.orders", { type: "bar", x: "currency", group: "status", top: 2 });
      if (pairs.kind !== "category") throw new Error("expected categories");
      expect(pairs.labels.length).toBeLessThanOrEqual(2);
    });

    it("counts every row once in a histogram", async () => {
      const bins = await chart("sales.orders", { type: "histogram", x: "total", bins: 20 });
      if (bins.kind !== "bins") throw new Error("expected bins");
      expect(bins.bins).toHaveLength(20);
      expect(total(bins.bins.map((b) => b.value))).toBe(await one("select count(*) from sales.orders where total is not null"));
    });

    it("runs every aggregate, a scatter plot and all suggestions", async () => {
      for (const agg of Object.keys(AGGREGATES) as Aggregate[]) await chart("sales.orders", { type: "bar", x: "status", agg, y: "total" });
      const points = await chart("sales.order_items", { type: "scatter", x: "quantity", y: "unit_price" });
      if (points.kind !== "points") throw new Error("expected points");
      expect(points.series[0].points.length).toBeGreaterThan(200);
      const ideas = suggestCharts(snap);
      expect(ideas.length).toBeGreaterThan(2);
      for (const idea of ideas) await chart(idea.spec.table, idea.spec);
    });

    it("finds view dependencies and design issues", () => {
      expect(snap.dependencies).toContainEqual({ source: "analytics.daily_revenue", target: "sales.orders" });
      const issues = Object.fromEntries(findIssues(snap).map((f) => [f.id, f.items.map((i) => i.tableId)]));
      expect(issues["no-pk"]).toContain("analytics.page_events");
      expect(issues["unindexed-fk"]).toContain("sales.order_items");
      expect(issues["unindexed-fk"]).not.toContain("logistics.shipment_events");
      expect(issues.isolated).toContain("analytics.exchange_rates");
      expect(indexSnapshot(snap).neighbours.get("sales.payments")).toEqual(new Set(["sales.orders"]));
    });

    it("pages by key and by offset to the same rows", async () => {
      const spec = (o = {}) => browseRequest.parse({ schema: "sales", table: "orders", pageSize: 50, ...o });
      const first = await adapter.browse(table("sales.orders"), spec());
      expect(first.rows).toHaveLength(50);
      expect(first.hasMore).toBe(true);
      const byKey = await adapter.browse(table("sales.orders"), spec({ page: 1, after: [first.rows[49][0]!] }));
      const byOffset = await adapter.browse(table("sales.orders"), spec({ page: 1 }));
      expect(byKey.rows).toEqual(byOffset.rows);
      const last = await adapter.browse(table("sales.orders"), spec({ page: 319 }));
      expect(last).toMatchObject({ hasMore: false });
      expect(last.rows).toHaveLength(50);
    });

    it("sorts, filters and searches", async () => {
      const t = table("catalog.products");
      const get = (o: object) => adapter.browse(t, browseRequest.parse({ schema: "catalog", table: "products", pageSize: 500, ...o }));
      const col = (n: string) => t.columns.findIndex((c) => c.name === n);
      const sorted = await get({ sort: [{ column: "price", desc: true }] });
      const prices = sorted.rows.map((r) => Number(r[col("price")]));
      expect(prices).toEqual([...prices].sort((a, b) => b - a));
      const filtered = await get({ filters: [{ column: "weight_g", op: "eq", value: "500" }, { column: "price", op: "gte", value: "20" }] });
      expect(filtered.rows.length).toBeGreaterThan(0);
      expect(filtered.rows.every((r) => r[col("weight_g")] === "500" && Number(r[col("price")]) >= 20)).toBe(true);
      expect((await get({ filters: [{ column: "description", op: "null" }] })).rows.every((r) => r[col("description")] === null)).toBe(true);
      expect((await get({ filters: [{ column: "weight_g", op: "in", value: "250, 1000" }] })).rows.every((r) => ["250", "1000"].includes(r[col("weight_g")]!))).toBe(true);
      const found = await get({ search: "lighthouse" });
      expect(found.rows.length).toBeGreaterThan(0);
      expect(await adapter.count(t, countRequest.parse({ schema: "catalog", table: "products", search: "lighthouse" }))).toEqual({ count: found.rows.length, exact: true });
      expect((await get({ filters: [{ column: "name", op: "contains", value: "%" }] })).rows).toHaveLength(0);
    });

    it("treats hostile input as data", async () => {
      const t = table("catalog.products");
      const evil = "x'; DROP TABLE catalog.products; --";
      const r = await adapter.browse(t, browseRequest.parse({ schema: "catalog", table: "products", search: evil, filters: [{ column: "name", op: "eq", value: evil }] }));
      expect(r.rows).toHaveLength(0);
      await expect(adapter.browse(t, browseRequest.parse({ schema: "catalog", table: "products", sort: [{ column: "price; DROP TABLE x", desc: false }] }))).rejects.toMatchObject({ code: "invalid" });
      await expect(adapter.browse(t, browseRequest.parse({ schema: "catalog", table: "products", filters: [{ column: "price", op: "eq", value: "abc" }] }))).rejects.toMatchObject({ code: "query" });
    });

    it("runs queries with a row limit and typed columns", async () => {
      const r = await adapter.execute(run("SELECT id, id AS id, total, status, placed_at, true AS yes, NULL::json AS j FROM sales.orders ORDER BY id -- note", { limit: 10 }), never);
      expect(r.rows).toHaveLength(10);
      expect(r).toMatchObject({ limited: true, command: "SELECT", affected: null });
      expect(r.columns.map((c) => c.family)).toEqual(["number", "number", "number", "enum", "datetime", "boolean", "json"]);
      expect(r.rows[0][5]).toBe("true");
      expect((await adapter.execute(run("EXPLAIN SELECT 1"), never)).rows.length).toBeGreaterThan(0);
      expect((await adapter.execute(run("SHOW work_mem"), never)).rows).toHaveLength(1);
      expect((await adapter.execute(run("SELECT 9007199254740993::int8 AS big"), never)).rows).toEqual([["9007199254740993"]]);
    });

    it("points at the failing character", async () => {
      await expect(adapter.execute(run("SELECT id,\n  nope\nFROM sales.orders"), never)).rejects.toMatchObject({ code: "query", extra: { sql: { line: 2, column: 3, sqlState: "42703" } } });
    });

    it("refuses every way of writing in read mode", async () => {
      const blocked = async (sql: string) => expect(adapter.execute(run(sql), never), sql).rejects.toMatchObject({ code: expect.stringMatching(/write_blocked|query/) });
      await blocked("DELETE FROM sales.orders");
      await blocked("SELECT 1; DELETE FROM sales.orders");
      await blocked("COMMIT; DROP TABLE sales.orders");
      await blocked("SET TRANSACTION READ WRITE");
      await blocked("DO $$ BEGIN SET TRANSACTION READ WRITE; DELETE FROM sales.payments; END $$");
      await blocked("SELECT nextval('sales.orders_id_seq')");
      await blocked("WITH d AS (DELETE FROM sales.payments RETURNING *) SELECT * FROM d");
      await blocked("SELECT set_config('transaction_read_only', 'off', true)");
      const { count } = await adapter.count(table("sales.orders"), countRequest.parse({ schema: "sales", table: "orders" }));
      expect(count).toBe(16000);
    });

    it("exports everything through a cursor", async () => {
      const t = table("sales.orders");
      let rows = 0;
      const seen = new Set<string>();
      for await (const batch of adapter.stream(t, exportRequest.parse({ schema: "sales", table: "orders", format: "csv", columns: ["id", "status"] }), never)) {
        expect(batch.columns.map((c) => c.name)).toEqual(["id", "status"]);
        rows += batch.rows.length;
        for (const r of batch.rows) seen.add(r[0]!);
      }
      expect(rows).toBe(16000);
      expect(seen.size).toBe(16000);
      // Walking away early must release the session.
      for await (const _ of adapter.stream(t, exportRequest.parse({ schema: "sales", table: "orders", format: "csv" }), never)) break;
      expect((await adapter.probe()).state).toBe("connected");
    });

    it("stops slow queries and recovers", async () => {
      const slow = "SELECT count(*) FROM generate_series(1, 4000000000)";
      const started = Date.now();
      await expect(adapter.execute(run(slow, { timeoutMs: 1000 }), never)).rejects.toMatchObject({ code: "timeout" });
      const abort = new AbortController();
      setTimeout(() => abort.abort(), 300);
      await expect(adapter.execute(run(slow), abort.signal)).rejects.toMatchObject({ code: "cancelled" });
      expect(Date.now() - started).toBeLessThan(10_000);
      expect((await adapter.execute(run("SELECT 1"), never)).rows).toEqual([["1"]]);
    });
  });
}
