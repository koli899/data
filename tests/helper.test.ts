import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ConnectionReport } from "@/shared/connection";
import { CODE_HEADER, newCode, newLocalId, type FoundDatabase } from "@/shared/local";
import type { DatabaseSnapshot, EngineId } from "@/shared/metadata";
import type { QueryResult } from "@/shared/query";
import { testServer } from "./mysql-suite";

process.env.USEQUERY_ALLOW_PRIVATE_NETWORKS = "true";
process.env.USEQUERY_ONLY_THIS_COMPUTER = "true";
const { createHelper } = await import("@/local/helper/server");

const SITE = "https://usequery.example.com", code = newCode();
type Reply = { status: number; headers: http.IncomingHttpHeaders; text: string; json: <T>() => T };

/** fetch() doesn't let a test choose the Host and Origin headers. */
const send = (port: number, method: string, path: string, { body, headers = {} }: { body?: unknown; headers?: Record<string, string | undefined> } = {}) => new Promise<Reply>((resolve, reject) => {
  const all = Object.fromEntries(Object.entries({ host: `127.0.0.1:${port}`, origin: SITE, [CODE_HEADER]: code, "content-type": "application/json", ...headers }).filter((h) => h[1] !== undefined));
  const request = http.request({ host: "127.0.0.1", port, method, path, headers: all as Record<string, string> }, async (response) => {
    const text = (await Array.fromAsync(response as AsyncIterable<Buffer>)).join("");
    resolve({ status: response.statusCode!, headers: response.headers, text, json: () => JSON.parse(text) });
  });
  request.on("error", reject);
  request.end(body === undefined ? undefined : JSON.stringify(body));
});

async function begin(writes: boolean) {
  const helper = createHelper({ site: SITE, code, version: "0.0.0", writes });
  await new Promise<void>((done) => helper.server.listen(0, "127.0.0.1", done));
  const { port } = helper.server.address() as AddressInfo;
  /** Reads the first part of an answer and hangs up. */
  const leave = (path: string, body: unknown) => new Promise<void>((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, method: "POST", path, headers: { origin: SITE, [CODE_HEADER]: code, "content-type": "application/json" } }, (response) => {
      response.on("error", () => {});
      response.once("data", () => { response.destroy(); resolve(); });
    });
    request.on("error", reject);
    request.end(JSON.stringify(body));
  });
  return { leave, close: () => helper.close(), send: (method: string, path: string, options?: Parameters<typeof send>[3]) => send(port, method, path, options) };
}
let reading: Awaited<ReturnType<typeof begin>>, writing: Awaited<ReturnType<typeof begin>>;
beforeAll(async () => { [reading, writing] = await Promise.all([begin(false), begin(true)]); });
afterAll(() => Promise.all([reading.close(), writing.close()]));

const settings = (engine: EngineId, port: number, over = {}) => ({ name: "x", engine, host: "localhost", port, database: "tidewater", username: "quarry_reader", password: "reader-password", sslMode: "prefer", color: 1, allowWrites: false, ...over });
const ask = (sql: string, extra = {}) => ({ runId: crypto.randomUUID(), sql, ...extra });

describe("who the helper talks to", () => {
  it("answers its own page", async () => {
    const reply = await reading.send("GET", "/hello");
    expect(reply.json()).toEqual({ name: "usequery-connect", protocol: 1, version: "0.0.0", writes: false });
    expect(reply.headers["access-control-allow-origin"]).toBe(SITE);
  });

  it("turns away other sites, other names for this computer, and programs without an origin", async () => {
    for (const headers of [{ origin: "https://evil.example.com" }, { origin: `${SITE}.evil.com` }, { origin: "null" }, { origin: undefined }, { host: "evil.example.com" }, { host: "evil.example.com:4983" }]) {
      for (const method of ["GET", "OPTIONS"]) {
        const reply = await reading.send(method, "/hello", { headers });
        expect(reply.status, JSON.stringify(headers)).toBe(403);
        expect(reply.text).toBe("");
        expect(reply.headers["access-control-allow-origin"]).toBeUndefined();
      }
    }
  });

  it("needs the code for everything", async () => {
    for (const wrong of [undefined, "", newCode(), `${code}0`]) {
      for (const [method, path] of [["GET", "/hello"], ["GET", "/found"], ["POST", "/test"], ["GET", `/connections/${newLocalId()}/snapshot`]]) {
        expect((await reading.send(method, path, { headers: { [CODE_HEADER]: wrong } })).status).toBe(403);
      }
    }
  });

  it("lets the browser check first, without the code", async () => {
    const reply = await reading.send("OPTIONS", "/hello", { headers: { [CODE_HEADER]: undefined } });
    expect(reply.status).toBe(204);
    expect(reply.headers).toMatchObject({ "access-control-allow-headers": expect.stringContaining(CODE_HEADER), "access-control-allow-private-network": "true" });
  });

  it("refuses requests it can't read", async () => {
    expect((await reading.send("POST", "/test", { body: "x".repeat(1_100_000) })).status).toBe(400);
    expect((await reading.send("POST", "/test", { body: { engine: "oracle" } })).status).toBe(400);
    expect((await reading.send("GET", "/etc/passwd")).status).toBe(404);
    expect((await reading.send("GET", "/connections/not-local/snapshot")).status).toBe(404);
  });

  it("only opens databases on this computer", async () => {
    for (const host of ["10.0.0.1", "192.168.1.5", "169.254.169.254", "93.184.215.14"]) {
      expect((await reading.send("POST", "/test", { body: settings("postgres", 5432, { host }) })).json<ConnectionReport>()).toMatchObject({ state: "blocked" });
    }
  });

  it("doesn't open files", async () => {
    const reply = await reading.send("POST", "/test", { body: settings("sqlite", 0, { host: "", username: "", password: "", database: "/etc/passwd" }) });
    expect(reply.json<ConnectionReport>()).toMatchObject({ state: "unsupported" });
  });
});

const servers: [EngineId, number, string, string][] = [
  ["postgres", 55432, 'SELECT count(*) FROM "sales"."orders"', "DELETE FROM sales.orders"], ["mysql", 53306, "SELECT count(*) FROM orders", "DELETE FROM orders"],
  ["mariadb", 53307, "SELECT count(*) FROM orders", "DELETE FROM orders"], ["mongodb", 57017, "db.orders.countDocuments({})", "db.orders.deleteMany({})"],
];
for (const [engine, port, count, remove] of servers) {
  const { up } = await testServer(engine, port);
  describe.runIf(up)(`${engine} through the helper`, () => {
    const id = newLocalId(), at = `/connections/${id}`;
    it("is found by itself", async () => {
      expect((await reading.send("GET", "/found")).json<FoundDatabase[]>()).toContainEqual(expect.objectContaining({ engine, port }));
    });

    it("asks for the password until it has it", async () => {
      expect((await reading.send("GET", `${at}/health`)).json()).toMatchObject({ error: { state: "locked" } });
      expect((await reading.send("PUT", at, { body: settings(engine, port, { password: undefined }) })).status).toBe(400);
      expect((await reading.send("POST", "/test", { body: settings(engine, port, { password: "wrong" }) })).json()).toMatchObject({ state: "auth_failed" });
      expect((await reading.send("PUT", at, { body: settings(engine, port, { allowWrites: true }) })).status).toBe(200);
      expect((await reading.send("GET", `${at}/health`)).json()).toMatchObject({ state: "connected" });
    });

    it("shows the structure and runs queries", async () => {
      const snap = (await reading.send("GET", `${at}/snapshot`)).json<DatabaseSnapshot>();
      const orders = snap.tables.find((t) => t.name === "orders")!;
      expect(orders).toBeDefined();
      const result = (await reading.send("POST", `${at}/query`, { body: ask(count) })).json<QueryResult>();
      expect(Number(result.rows[0][0])).toBeGreaterThan(100);
      const spec = { schema: orders.schema, table: orders.name };
      expect((await reading.send("POST", `${at}/browse`, { body: { ...spec, pageSize: 25 } })).json<{ rows: unknown[] }>().rows).toHaveLength(25);
      const lines = (await reading.send("POST", `${at}/export`, { body: { ...spec, format: "csv" } })).text.trim().split("\n");
      expect(lines.length).toBeGreaterThan(Number(result.rows[0][0]));
      // MongoDB has no fixed columns, so there an unknown one only means no rows.
      if (engine !== "mongodb") expect((await reading.send("POST", `${at}/export`, { body: { ...spec, format: "csv", filters: [{ column: "nope", op: "eq", value: "1" }] } })).status).toBe(400);
    });

    it("doesn't write without --allow-writes, whatever the page asks for", async () => {
      expect((await reading.send("POST", `${at}/query`, { body: ask(remove, { mode: "write", confirmed: true }) })).json()).toMatchObject({ error: { code: "write_blocked" } });
      expect((await reading.send("POST", `${at}/query`, { body: ask(remove) })).status).not.toBe(200);
    });

    it("writes only when the connection allows it and the statement was confirmed", async () => {
      const [off, on] = [newLocalId(), newLocalId()];
      const open = (which: string, allowWrites: boolean) => writing.send("PUT", `/connections/${which}`, { body: settings(engine, port, { username: "quarry_admin", password: "admin-password", allowWrites }) });
      expect([(await open(off, false)).status, (await open(on, true)).status]).toEqual([200, 200]);
      const name = `helper_check_${Date.now()}`;
      const make = engine === "mongodb" ? `db.createCollection("${name}")` : `CREATE TABLE ${engine === "postgres" ? "public." : ""}${name} (id int)`;
      const drop = engine === "mongodb" ? `db.${name}.drop()` : `DROP TABLE ${engine === "postgres" ? "public." : ""}${name}`;
      const write = { mode: "write", confirmed: true };
      expect((await writing.send("POST", `/connections/${off}/query`, { body: ask(make, write) })).json()).toMatchObject({ error: { code: "write_blocked" } });
      expect((await writing.send("POST", `/connections/${on}/query`, { body: ask(make, { mode: "write" }) })).json()).toMatchObject({ error: { code: "write_blocked" } });
      const made = await writing.send("POST", `/connections/${on}/query`, { body: ask(make, write) });
      expect(made.status, made.text).toBe(200);
      const tables = (await writing.send("GET", `/connections/${on}/snapshot`)).json<DatabaseSnapshot>().tables;
      expect((await writing.send("POST", `/connections/${on}/query`, { body: ask(drop, write) })).status).toBe(200);
      expect(tables.some((t) => t.name === name)).toBe(true);
    });

    it("asks again for the password when the address changes, and forgets it when removed", async () => {
      const moved = await reading.send("PUT", at, { body: settings(engine, port, { host: "127.0.0.1", password: undefined }) });
      expect(moved.json()).toMatchObject({ error: { fields: { password: expect.any(String) } } });
      expect((await reading.send("PUT", at, { body: settings(engine, port, { password: undefined }) })).status).toBe(200);
      const twin = newLocalId();
      expect((await reading.send("POST", `${at}/clone`, { body: { id: twin, database: "tidewater", authSource: engine === "mongodb" ? "admin" : "" } })).status).toBe(200);
      expect((await reading.send("GET", `/connections/${twin}/health`)).json()).toMatchObject({ state: "connected" });
      await reading.send("DELETE", at);
      expect((await reading.send("GET", `${at}/health`)).json()).toMatchObject({ error: { state: "locked" } });
      expect((await reading.send("GET", `/connections/${twin}/health`)).status).toBe(200);
    });

    it("stops reading for an export that nobody waits for", async () => {
      const on = newLocalId();
      await reading.send("PUT", `/connections/${on}`, { body: settings(engine, port) });
      const { tables } = (await reading.send("GET", `/connections/${on}/snapshot`)).json<DatabaseSnapshot>();
      const { schema, name: table } = tables.reduce((a, b) => (b.kind === "table" && (b.rowEstimate ?? 0) > (a.rowEstimate ?? 0) ? b : a));
      for (let i = 0; i < 12; i++) await reading.leave(`/connections/${on}/export`, { schema, table, format: "json" });
      // Every one of them had a database session. If one stayed, the pool would be empty by now.
      expect((await reading.send("GET", `/connections/${on}/health`)).json()).toMatchObject({ state: "connected" });
    });

    it("stops a query when asked", async () => {
      const slow = { postgres: "SELECT pg_sleep(20)", mysql: "SELECT sleep(20)", mariadb: "SELECT sleep(20)", mongodb: "db.orders.aggregate([{ $limit: 1 }, { $project: { x: { $function: { body: 'function() { sleep(20000); return 1 }', args: [], lang: 'js' } } } }])" }[engine as "postgres"];
      const on = newLocalId();
      await reading.send("PUT", `/connections/${on}`, { body: settings(engine, port) });
      const body = ask(slow), started = Date.now();
      const running = reading.send("POST", `/connections/${on}/query`, { body });
      await new Promise((r) => setTimeout(r, 500));
      await reading.send("POST", `/connections/${on}/query/cancel`, { body: { runId: body.runId } });
      expect((await running).json()).toMatchObject({ error: { code: "cancelled" } });
      expect(Date.now() - started).toBeLessThan(8000);
    });
  });
}
