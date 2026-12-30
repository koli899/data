import net from "node:net";
import { describe, expect, it } from "vitest";
import { createPostgresAdapter } from "@/server/adapters/postgres";
import type { ConnectionSecrets } from "@/server/adapters/types";
import { browseRequest, exportRequest } from "@/shared/browse";
import { queryRequest } from "@/shared/query";
import { adapterSuite, never } from "./adapter-suite";

const reader: ConnectionSecrets = { host: "localhost", port: 55432, database: "tidewater", username: "quarry_reader", password: "reader-password", sslMode: "prefer", sslCa: null };
const admin = { ...reader, username: "quarry_admin", password: "admin-password" };
const up = await new Promise<boolean>((resolve) => {
  const s = net.connect(reader.port, "127.0.0.1", () => { s.end(); resolve(true); });
  s.on("error", () => resolve(false));
});
if (!up) console.warn("Skipping network tests. Start the database with: docker compose up -d");

const probe = async (over: Partial<ConnectionSecrets>) => {
  const adapter = await createPostgresAdapter({ ...reader, ...over });
  try { return await adapter.probe(); } finally { await adapter.close(); }
};

describe.runIf(up)("network PostgreSQL", () => {
  adapterSuite("adapter contract", () => createPostgresAdapter(reader));

  it("never stops the next query by mistake", async () => {
    const adapter = await createPostgresAdapter(reader);
    try {
      const table = (await adapter.introspect()).tables.find((t) => t.id === "analytics.page_events")!;
      for (let i = 0; i < 40; i++) {
        const stop = new AbortController();
        // The request to stop is still on its way when the export has already ended.
        for await (const _ of adapter.stream(table, exportRequest.parse({ schema: table.schema, table: table.name, format: "json" }), stop.signal)) { stop.abort(); break; }
        expect((await adapter.probe()).state).toBe("connected");
      }
    } finally { await adapter.close(); }
  });

  it("names each connection failure", async () => {
    expect(await probe({ password: "wrong" })).toMatchObject({ state: "auth_failed" });
    expect(await probe({ username: "nobody" })).toMatchObject({ state: "auth_failed" });
    expect(await probe({ database: "nope" })).toMatchObject({ state: "database_missing" });
    expect(await probe({ port: 1 })).toMatchObject({ state: "refused" });
    expect(await probe({ sslMode: "require" })).toMatchObject({ state: "ssl_error" });
    await expect(createPostgresAdapter({ ...reader, host: "no-such-host.invalid" })).rejects.toMatchObject({ state: "host_not_found" });
  });

  it("times out on a server that accepts but never answers", async () => {
    const server = net.createServer(() => {}).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    expect(await probe({ host: "127.0.0.1", port: (server.address() as net.AddressInfo).port, sslMode: "disable" })).toMatchObject({ state: "timeout" });
    server.close();
  });

  it("recognises roles that can write", async () => {
    expect(await probe({})).toMatchObject({ canWrite: false, encrypted: false });
    expect(await probe({ ...admin })).toMatchObject({ canWrite: true });
  });

  it("handles awkward names, partitions and exact numbers", async () => {
    const adapter = await createPostgresAdapter(reader);
    const snap = await adapter.introspect();
    const odd = snap.tables.find((t) => t.name === 'Mixed.Case "Table"')!;
    expect(odd.id).toBe('Odd Names.Mixed\\.Case "Table"');
    const spec = (o = {}) => browseRequest.parse({ schema: odd.schema, table: odd.name, ...o });
    expect((await adapter.browse(odd, spec({ sort: [{ column: "Select", desc: true }] }))).rows[0][0]).toBe("100%_x\\");
    expect((await adapter.browse(odd, spec({ filters: [{ column: "user", op: "contains", value: "%_x\\" }] }))).rows).toHaveLength(1);
    expect((await adapter.row(odd, { user: "a'b" })).row).toEqual(["a'b", "1", '{"k": "v"}']);
    const parts = snap.tables.filter((t) => t.schema === "Odd Names" && t.name.startsWith("measurements"));
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ kind: "partitioned", partitions: 2, rowEstimate: 400 });
    expect(parts[0].sizeBytes).toBeGreaterThan(0);
    const big = snap.tables.find((t) => t.name === "big_numbers")!;
    expect((await adapter.browse(big, browseRequest.parse({ schema: big.schema, table: big.name }))).rows[0]).toEqual(["9223372036854775807", "0.1234567890123456789012345678"]);
    expect(snap.siblings.map((s) => s.name)).toContain("archive");
    await adapter.close();
  });

  it("writes only in write mode, and leaves no session state behind", async () => {
    const adapter = await createPostgresAdapter(admin);
    const run = (sql: string, mode: "read" | "write" = "write") => adapter.execute(queryRequest.parse({ runId: crypto.randomUUID(), sql, mode, confirmed: true }), never);
    try {
      await run("CREATE TABLE public.scratch (id int PRIMARY KEY)");
      expect(await run("INSERT INTO public.scratch SELECT generate_series(1, 5)")).toMatchObject({ command: "INSERT", affected: 5 });
      expect((await run("SELECT nextval('sales.orders_id_seq') > 0 AS ok")).rows).toEqual([["true"]]);
      await run("VACUUM public.scratch");
      await run("SET statement_timeout = 1");
      expect((await run("SELECT count(*) FROM public.scratch", "read")).rows).toEqual([["5"]]);
      await expect(run("DELETE FROM public.scratch", "read")).rejects.toMatchObject({ code: "write_blocked" });
    } finally {
      await run("DROP TABLE IF EXISTS public.scratch");
      await adapter.close();
    }
  });
});
