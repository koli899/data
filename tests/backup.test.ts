import { readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { CopyExecutor, extensionsAt, extensionsIn, keepText, loadBackup, readBackup } from "@/local/backup";
import { LocalDatabase } from "@/local/database";
import { isPointless, readDump } from "@/local/dump";
import { PostgresAdapter } from "@/server/adapters/postgres/adapter";
import type { BrowseResult } from "@/shared/browse";
import type { DatabaseSnapshot } from "@/shared/metadata";
import type { QueryResult } from "@/shared/query";
import { readStructure, STRUCTURE_SQL } from "@/shared/structure-paste";

const dump = readFileSync(path.join(import.meta.dirname, "fixtures", "backup.sql"), "utf8");
const never = new AbortController().signal;
const pglite = path.join(import.meta.dirname, "..", "node_modules", "@electric-sql", "pglite", "dist");
const start = (text: string) => PGlite.create({ extensions: extensionsAt(extensionsIn(text), (name) => new URL(`file://${pglite}/${name}.tar.gz`)) });
const steps = (text: string) => [...readDump(text)].map((s) => s.sql.trim());
const file = (content: BlobPart) => new Blob([content]);

describe("reading a backup", () => {
  it("splits statements, rows and psql's own instructions", () => {
    const all = [...readDump(dump)];
    const rows = all.filter((s) => s.rows !== undefined);
    expect(rows.map((s) => s.rows!.split("\n").length - 1)).toEqual([3, 2, 0]);
    expect(rows[0].rows).toContain("\\\\.\t\\N");
    expect(all[0].sql).toMatch(/^\\restrict/);
    expect(all.at(-1)!.sql).toMatch(/^\\unrestrict/);
    expect(all.find((s) => s.sql.includes("FUNCTION shop.touch() RETURNS"))!.sql.trim()).toMatch(/\$_\$$/);
    expect(all.find((s) => s.sql.includes("BEGIN ATOMIC"))!.sql.trim()).toMatch(/END$/);
    expect(all.every((s, i) => i === 0 || s.end >= all[i - 1].end)).toBe(true);
  });

  it("keeps semicolons that are not the end", () => {
    expect(steps(`SELECT ';' ; SELECT ";", $$a;b$$, $x$ ' ; $$ $x$; /* ; */ SELECT E'\\';' -- ;\n;SELECT 1`)).toEqual([
      "SELECT ';'", `SELECT ";", $$a;b$$, $x$ ' ; $$ $x$`, `/* ; */ SELECT E'\\';' -- ;`, "SELECT 1",
    ]);
  });

  it("copes with rows that are cut off, empty or end with Windows line breaks", () => {
    const rows = (text: string) => [...readDump(text)].map((s) => s.rows);
    expect(rows("COPY t FROM stdin;\n1\n2")).toEqual(["1\n2"]);
    expect(rows("COPY t FROM stdin;\n\\.\nSELECT 1;")).toEqual(["", undefined]);
    expect(rows("COPY t FROM stdin;\r\n1\r\n\\.\r\nSELECT 1;")).toEqual(["1\r\n", undefined]);
  });

  it("passes over what means nothing in a copy", () => {
    for (const sql of ["ALTER TABLE a.b OWNER TO me", "GRANT ALL ON x TO y", "CREATE ROLE a", "SET ROLE x", "COMMENT ON EXTENSION a IS 'b'", "BEGIN", "COMMIT"]) expect(isPointless(sql), sql).toBe(true);
    for (const sql of ["ALTER TABLE a ADD COLUMN owner int", "CREATE TABLE grants (id int)", "COMMENT ON TABLE a IS 'owner to'", "INSERT INTO a VALUES ('ALTER TABLE x OWNER TO y')"]) expect(isPointless(sql), sql).toBe(false);
  });

  it("reads compressed files and files from PowerShell", async () => {
    expect(await readBackup(file(gzipSync("SELECT 1;")))).toBe("SELECT 1;");
    expect(await readBackup(file(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("SELECT 'é';", "utf16le")])))).toBe("SELECT 'é';");
    await expect(readBackup(file(gzipSync("SELECT 1;".repeat(9999)).subarray(0, 60)))).rejects.toThrow("damaged");
  });

  it("says what to do with files it can't open", async () => {
    const refused = (content: BlobPart, message: string) => expect(readBackup(file(content))).rejects.toThrow(message);
    await refused("PGDMP\x01\x0e", "pg_restore");
    await refused(gzipSync("PGDMP\x01\x0e"), "pg_restore");
    await refused("SQLite format 3\0", "SQLite");
    await refused("PK\x03\x04", "ZIP");
    await refused("-- MySQL dump 10.13\n", "MySQL");
    await refused("--\n-- PostgreSQL database cluster dump\n--", "every database");
    await refused("a\0b", "text file");
  });
});

describe("a copy", () => {
  let copy: LocalDatabase, db: PGlite, loaded: Awaited<ReturnType<typeof loadBackup>>;
  const shares: number[] = [];
  const call = <T>(method: string, action: string, input?: unknown) => copy.handle(method, action, input, never) as Promise<T>;
  const query = (sql: string, extra = {}) => call<QueryResult>("POST", "query", { runId: crypto.randomUUID(), sql, ...extra });
  beforeAll(async () => {
    db = await start(dump);
    loaded = await loadBackup(db, dump, (share) => shares.push(share));
    copy = new LocalDatabase("postgres", false, async () => new PostgresAdapter(new CopyExecutor(keepText(db))));
  });

  it("holds everything but what can't work here, and says what that was", () => {
    expect(loaded.more).toBe(0);
    expect(loaded.skipped.map((s) => s.sql)).toEqual([expect.stringContaining("timescaledb"), expect.stringContaining("USING columnar")]);
    expect(shares.at(-1)).toBeLessThanOrEqual(1);
  });

  it("knows its tables and relationships", async () => {
    const snap = await call<DatabaseSnapshot>("GET", "snapshot");
    expect(snap.tables.map((t) => t.id).sort()).toEqual(["shop.Empty One", "shop.orders", "shop.paid", "shop.people"]);
    expect(snap.tables.find((t) => t.id === "shop.orders")).toMatchObject({ rowEstimate: 3, primaryKey: ["id"], comment: `What people bought; it's "quoted"` });
    expect(snap.relations.map((r) => r.name).sort()).toEqual(["orders_person_id_fkey", "people_manager_id_fkey"]);
  });

  it("keeps every digit of large numbers and dates", async () => {
    const page = await call<BrowseResult>("POST", "browse", { schema: "shop", table: "orders", sort: [{ column: "id", desc: true }] });
    const [first] = page.rows, at = (name: string) => first[page.columns.findIndex((c) => c.name === name)];
    expect(at("id")).toBe("9007199254740993");
    expect(at("total")).toBe("12345678901234567890.0123456789");
    expect(at("note")).toBe("line one\nline two; it's");
    expect(at("placed_at")).toContain("03:04:05.678901");
    expect((await query("SELECT note FROM shop.orders WHERE id = 2")).rows).toEqual([["\\."]]);
    expect((await query("SELECT shop.twice(21), email = 'ANA@example.com' FROM shop.people WHERE id = 2")).rows).toEqual([["42", "true"]]);
  });

  it("can't be changed", async () => {
    await expect(query("DELETE FROM shop.orders")).rejects.toThrow();
    await expect(query("DELETE FROM shop.orders", { mode: "write", confirmed: true })).rejects.toMatchObject({ code: "write_blocked" });
    await expect(query("SELECT nextval('shop.orders_id_seq')")).rejects.toThrow();
    await expect(query("SELECT 1; DELETE FROM shop.orders")).rejects.toThrow("one statement");
    expect(await call("POST", "count", { schema: "shop", table: "orders", exact: true })).toMatchObject({ count: 3 });
  });

  it("gives no answer about tables it doesn't have", async () => {
    await expect(call("POST", "browse", { schema: "pg_catalog", table: "pg_authid" })).rejects.toMatchObject({ code: "not_found" });
    await expect(call("PUT", "anything")).rejects.toMatchObject({ code: "not_found" });
  });

  it("exports rows and shows definitions", async () => {
    const { name, pieces } = await copy.export({ schema: "shop", table: "people", format: "csv" }, never);
    expect(name).toMatch(/people.*\.csv$/);
    expect((await Array.fromAsync(pieces)).join("")).toContain("Ana@Example.com");
    expect(await call("GET", "definition", { schema: "shop", table: "paid" })).toMatchObject({ sql: expect.stringMatching(/FROM shop\.orders\s+WHERE/) });
  });

  it("opens again from what was stored", async () => {
    const stored = await db.dumpDataDir("gzip");
    const again = await PGlite.create({ loadDataDir: stored, extensions: extensionsAt(["citext"], () => new URL(`file://${pglite}/citext.tar.gz`)) });
    expect((await again.query("SELECT count(*)::int AS n FROM shop.people WHERE email = 'ana@example.com'")).rows).toEqual([{ n: 1 }]);
    await again.close();
  });

  it("gives the same structure when it's pasted", async () => {
    const { rows } = await db.query<string[]>(STRUCTURE_SQL, [], { rowMode: "array" });
    const pasted = readStructure(rows[0][0]);
    const direct = await call<DatabaseSnapshot>("GET", "snapshot");
    const bare = (s: DatabaseSnapshot) => ({ ...s, capturedAt: "" });
    expect(bare(pasted.snapshot)).toEqual(bare(direct));
    expect(Object.keys(pasted.definitions)).toEqual(["shop.paid"]);
  });

  it("stops at files without tables, and at files with several databases", async () => {
    await expect(loadBackup(db, "SELECT 1; \\connect one\n\\connect two\n", () => {})).rejects.toThrow("more than one database");
    const empty = await PGlite.create();
    await expect(loadBackup(empty, "SELECT 1;", () => {})).rejects.toThrow("no tables");
    await expect(loadBackup(empty, "CREATE TABLE a (b nothing);", () => {})).rejects.toThrow("The first problem was");
    await empty.close();
  });
});
