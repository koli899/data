import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConnectionDto, ConnectionReport } from "@/shared/connection";
import { CODE_HEADER, isLocalId, newCode, newLocalId, CODE_PATTERN } from "@/shared/local";
import type { HistoryEntry, SavedQuery } from "@/shared/query";
import type { PastedStructure } from "@/shared/structure-paste";

// The browser's own database, as a map.
const disk = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@/lib/local/disk", () => ({
  read: async (key: string) => disk.get(key), write: async (key: string, value: unknown) => void disk.set(key, value), remove: async (key: string) => void disk.delete(key),
  update: async (key: string, change: (before: unknown) => unknown) => { const next = change(disk.get(key)); disk.set(key, next); return next; },
}));
vi.stubGlobal("location", { hostname: "localhost", assign: () => {} });
const calls: { url: string; init: RequestInit }[] = [];
let answer: (url: string, init: RequestInit) => Response | Promise<Response>;
vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => { calls.push({ url, init }); return answer(url, init); });

const { api } = await import("@/lib/api");
const { keepHere } = await import("@/lib/local/router");
const { useLocal } = await import("@/lib/local/store");
const { helperStatus } = await import("@/lib/local/helper");

const input = { name: "Shop", engine: "postgres", host: "localhost", port: 5432, database: "shop", username: "me", password: "top-secret", sslMode: "prefer", color: 1, allowWrites: false };
const toServer = () => calls.filter((c) => c.url.startsWith("/api"));
const HELLO = { name: "usequery-connect", protocol: 1, version: "0.1.0", writes: false };
const helper = (respond: (path: string, init: RequestInit) => unknown) => (url: string, init: RequestInit) => {
  if (!url.startsWith("http://127.0.0.1:4983")) return url.startsWith("/api") ? Response.json([]) : Promise.reject(new TypeError("Failed to fetch"));
  const path = url.slice("http://127.0.0.1:4983".length);
  const result = path === "/hello" ? HELLO : respond(path, init);
  return result instanceof Response ? result : Response.json(result);
};

beforeEach(async () => {
  disk.clear();
  useLocal.setState({ owner: null, ready: false, entries: [], codes: {} });
  useLocal.getState().begin("ana");
  answer = helper(() => ({ ok: true }));
  await helperStatus(false); // Finds it again after a test where it moved.
  calls.length = 0;
});

describe("codes and ids", () => {
  it("makes codes that the helper accepts and that differ", () => {
    const codes = Array.from({ length: 200 }, newCode);
    expect(codes.every((c) => CODE_PATTERN.test(c))).toBe(true);
    expect(new Set(codes).size).toBe(200);
    expect(isLocalId(newLocalId())).toBe(true);
    expect(isLocalId(crypto.randomUUID())).toBe(false);
  });
  it("keeps one code for each account", () => {
    const { ana } = useLocal.getState().codes;
    useLocal.getState().begin("ben");
    expect(useLocal.getState().codes.ben).not.toBe(ana);
    useLocal.getState().begin("ana");
    expect(useLocal.getState().codes.ana).toBe(ana);
  });
});

describe("a database behind the helper", () => {
  const create = () => api<ConnectionDto>("/local/connections", { body: input });

  it("never sends anything to the server, and never keeps the password", async () => {
    const connection = await create();
    expect(connection).toMatchObject({ local: "helper", database: "shop" });
    answer = helper((path) => (path.endsWith("/query") ? { rows: [["1"]], columns: [], affected: null } : { state: "connected" }));
    await api("/local/connections/test", { body: input });
    for (const path of ["health", "snapshot"]) await api(`/connections/${connection.id}/${path}`);
    await api(`/connections/${connection.id}/query`, { body: { runId: "1", sql: "SELECT 1" } });
    await api("/saved-queries", { body: { connectionId: connection.id, name: "a", sql: "SELECT 1" } });
    await api(`/saved-queries?connection=${connection.id}`);
    await api(`/history?connection=${connection.id}`);
    expect(toServer()).toEqual([]);
    expect(calls.every((c) => new Headers(c.init.headers).get(CODE_HEADER) === useLocal.getState().codes.ana && c.init.credentials === "omit")).toBe(true);
    expect(JSON.stringify([useLocal.getState(), [...disk]])).not.toContain("top-secret");
  });

  it("is only there for the account that added it", async () => {
    const { id } = await create();
    useLocal.getState().begin("ben");
    await expect(api(`/connections/${id}/snapshot`)).rejects.toMatchObject({ code: "not_found" });
    expect(toServer()).toEqual([]);
  });

  it("isn't added when the helper refuses", async () => {
    answer = helper(() => Response.json({ error: { code: "invalid", message: "Enter the password again." } }, { status: 400 }));
    await expect(create()).rejects.toThrow("password again");
    expect(useLocal.getState().entries).toEqual([]);
  });

  it("reports a helper that stopped as a state, not as a crash", async () => {
    const { id } = await create();
    answer = () => Promise.reject(new TypeError("Failed to fetch"));
    expect(await api<ConnectionReport>(`/connections/${id}/health`)).toMatchObject({ state: "helper_missing" });
    answer = helper(() => Response.json({ error: { code: "connection", message: "Enter it again.", state: "locked" } }, { status: 502 }));
    expect(await api<ConnectionReport>(`/connections/${id}/health`)).toMatchObject({ state: "locked", message: "Enter it again." });
  });

  it("changes, copies to another database on the server, and goes away", async () => {
    const connection = await create();
    const changed = await api<ConnectionDto>(`/connections/${connection.id}`, { method: "PATCH", body: { ...input, name: "Renamed", password: undefined } });
    expect(changed).toMatchObject({ id: connection.id, name: "Renamed" });
    const twin = await api<ConnectionDto>(`/connections/${connection.id}/clone`, { body: { database: "other" } });
    expect(twin).toMatchObject({ database: "other", name: "other", allowWrites: false });
    expect(await api<ConnectionDto>(`/connections/${connection.id}/clone`, { body: { database: "other" } })).toMatchObject({ id: twin.id });
    // Deleting works while the helper is off, too.
    answer = () => Promise.reject(new TypeError("Failed to fetch"));
    await api(`/connections/${connection.id}`, { method: "DELETE" });
    expect(useLocal.getState().entries.map((e) => e.id)).toEqual([twin.id]);
  });

  it("knows a helper that belongs to another page, or is too old", async () => {
    expect(await helperStatus(false)).toMatchObject({ state: "ready" });
    answer = (url) => (url.endsWith("/hello") ? Response.json({ ...HELLO, protocol: 99 }) : Response.json({}));
    expect(await helperStatus(false)).toEqual({ state: "outdated" });
    answer = (url) => (url.endsWith("/hello") ? Response.json({ error: { code: "forbidden", message: "" } }, { status: 403 }) : Response.json({}));
    expect(await helperStatus(false)).toEqual({ state: "other" });
    answer = (_, init) => (init.mode === "no-cors" ? new Response() : Promise.reject(new TypeError("Failed to fetch")));
    expect(await helperStatus(false)).toEqual({ state: "other" });
    answer = () => Promise.reject(new TypeError("Failed to fetch"));
    expect(await helperStatus(false)).toEqual({ state: "missing" });
    // Another account's helper took the first port.
    answer = (url) => (url.startsWith("http://127.0.0.1:4983") ? Response.json({ error: { code: "forbidden", message: "" } }, { status: 403 }) : Response.json(HELLO));
    expect(await helperStatus(false)).toMatchObject({ state: "ready" });
  });
});

describe("history and saved queries", () => {
  it("stay in this browser, without passwords, next to the server's", async () => {
    const { id } = await api<ConnectionDto>("/local/connections", { body: input });
    const run = (sql: string, extra = {}) => api(`/connections/${id}/query`, { body: { runId: crypto.randomUUID(), sql, ...extra } }).catch(() => {});
    answer = helper(() => ({ rows: [["1"]], columns: [], affected: null }));
    await run("SELECT 1");
    await run("CREATE ROLE a PASSWORD 'hunter2'");
    await run("SELECT 2", { source: "chart" });
    answer = helper(() => Response.json({ error: { code: "query", message: "no such table" } }, { status: 400 }));
    await run("SELECT * FROM nope");
    const own = await api<HistoryEntry[]>(`/history?connection=${id}`);
    expect(own.map((h) => h.status)).toEqual(["error", "ok", "ok"]);
    expect(JSON.stringify(own)).not.toContain("hunter2");
    expect(await api<HistoryEntry[]>(`/history?connection=${id}&status=error`)).toHaveLength(1);
    const server = { ...own[0], id: "server", connectionId: "server", createdAt: "2020-01-01T00:00:00.000Z" };
    answer = () => Response.json([server]);
    expect((await api<HistoryEntry[]>("/history")).map((h) => h.id)).toEqual([...own.map((h) => h.id), "server"]);

    const saved = await api<SavedQuery>("/saved-queries", { body: { connectionId: id, name: "a", sql: "SELECT 1" } });
    expect(await api(`/saved-queries?connection=${id}`)).toEqual([saved]);
    await api(`/saved-queries/${saved.id}`, { method: "DELETE" });
    expect(await api(`/saved-queries?connection=${id}`)).toEqual([]);
    expect(await api(`/history?connection=${id}`, { method: "DELETE" })).toEqual({ deleted: 3 });
  });
});

describe("a pasted structure", () => {
  it("answers from what was stored, and has no rows", async () => {
    const id = newLocalId(), snapshot = { tables: [{ id: "a.b", schema: "a", name: "b" }] } as PastedStructure["snapshot"];
    await keepHere(id, "structure", { name: "x".repeat(99), database: "shop", color: 3 }, { snapshot, definitions: { "a.b": "SELECT 1" } });
    expect(useLocal.getState().entries[0]).toMatchObject({ local: "structure", owner: "ana", name: "x".repeat(60) });
    expect(await api(`/connections/${id}/snapshot`)).toEqual(snapshot);
    expect(await api(`/connections/${id}/definition?schema=a&table=b`)).toEqual({ sql: "SELECT 1" });
    expect(await api(`/connections/${id}/health`)).toMatchObject({ state: "connected" });
    await expect(api(`/connections/${id}/query`, { body: { runId: "1", sql: "SELECT 1" } })).rejects.toThrow("Only the structure");
    await expect(api(`/connections/${id}/browse`, { body: {} })).rejects.toThrow("Only the structure");
    await api(`/connections/${id}`, { method: "DELETE" });
    expect([...disk.keys()].filter((k) => k.includes(id))).toEqual([]);
    expect(calls).toEqual([]);
  });
});
