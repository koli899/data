import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMariadbAdapter, createMysqlAdapter } from "@/server/adapters/mysql";
import type { DatabaseAdapter } from "@/server/adapters/types";
import { browseRequest, exportRequest } from "@/shared/browse";
import { checkDraft, draftSql, newColumn, newTable, type Draft } from "@/shared/design";
import type { DatabaseSnapshot } from "@/shared/metadata";
import { queryRequest } from "@/shared/query";
import { splitStatements } from "@/shared/sql";
import { mysqlSuite, testServer } from "./mysql-suite";

const server = await testServer("mariadb", Number(process.env.MARIADB_TEST_PORT ?? 53307));
mysqlSuite("mariadb", createMariadbAdapter, server);

const never = new AbortController().signal;
const ask = (sql: string, extra = {}) => queryRequest.parse({ runId: crypto.randomUUID(), sql, ...extra });

/** Needs sample/mariadb/extras.sql, which needs MariaDB 10.7. */
const extras = server.up && await (async () => {
  const adapter = await createMariadbAdapter({ ...server.admin, database: "maria_only" });
  try { return (await adapter.probe()).state === "connected"; } finally { await adapter.close(); }
})();
if (server.up && !extras) console.warn("Skipping the tests of MariaDB's own features: this server doesn't have the maria_only database.");

describe.runIf(extras)("what only MariaDB has", () => {
  const home = "maria_only";
  let adapter: DatabaseAdapter, strong: DatabaseAdapter;
  let snap: DatabaseSnapshot;
  const table = (name: string) => snap.tables.find((t) => t.id === `${home}.${name}`)!;
  const column = (t: string, c: string) => table(t).columns.find((x) => x.name === c)!;
  const open = (name: string, o: object = {}) => adapter.browse(table(name), browseRequest.parse({ schema: home, table: name, ...o }));
  const run = (sql: string, mode: "read" | "write" = "read", on = strong) => on.execute(ask(sql, { mode, confirmed: true }), never);
  beforeAll(async () => {
    adapter = await createMariadbAdapter({ ...server.reader, database: home });
    strong = await createMariadbAdapter({ ...server.admin, database: home });
    snap = await adapter.introspect();
  }, 60_000);
  afterAll(async () => { await adapter?.close(); await strong?.close(); });

  it("tells MariaDB from MySQL, in both directions", async () => {
    const probe = async (create: typeof createMysqlAdapter, port: number) => {
      const other = await create({ ...server.reader, port });
      try { return await other.probe(); } finally { await other.close(); }
    };
    expect(await probe(createMysqlAdapter, server.reader.port)).toMatchObject({ state: "wrong_engine", actual: "mariadb", message: expect.stringContaining("This server is MariaDB, not MySQL.") });
    const mysql = await testServer("mysql", Number(process.env.MYSQL_TEST_PORT ?? 53306));
    if (mysql.up) expect(await probe(createMariadbAdapter, mysql.reader.port)).toMatchObject({ state: "wrong_engine", actual: "mysql" });
  });

  it("shows the types that were declared, not how they are stored", () => {
    expect(column("sensors", "id")).toMatchObject({ type: "uuid", family: "uuid", default: "uuid()", nullable: false });
    expect(column("sensors", "label").default).toBe("'it''s \\\\ new'");
    expect(column("sensors", "address")).toMatchObject({ type: "inet6", family: "other", default: null });
    expect(column("sensors", "payload")).toMatchObject({ type: "json", family: "json", default: null });
    expect(column("sensors", "notes")).toMatchObject({ type: "longtext", family: "text" });
    expect(column("sensors", "raw_text")).toMatchObject({ type: "text", family: "text" });
    expect(column("sensors", "seen_at").default).toBe("current_timestamp(3) ON UPDATE current_timestamp(3)");
    expect(column("sensors", "doubled")).toMatchObject({ generated: "virtual", default: null });
    const checks = table("sensors").constraints.filter((c) => c.type === "check").map((c) => [c.name, c.columns, c.definition]);
    // The check that makes payload JSON is part of its type. The others were written by someone.
    expect(checks).toEqual([
      ["battery", ["battery"], "CHECK (`battery` between 0 and 100)"],
      ["raw_text", ["raw_text"], "CHECK (json_valid(`raw_text`))"],
      ["reading_or_note", ["notes", "reading"], expect.stringContaining("`reading` is not null or `notes` <> 'it\\'s'")],
    ]);
    expect(table("sensors").indexes.find((i) => i.name === "sensors_quiet_idx")?.definition).toMatch(/ IGNORED$/);
  });

  it("knows its tables, keys and views", () => {
    expect(snap.tables.map((t) => [t.name, t.kind])).toEqual(expect.arrayContaining([["latest", "view"], ["prices", "table"], ["readings", "table"], ["sensors", "table"]]));
    expect(snap.tables.map((t) => t.name)).not.toContain("ticket_numbers");
    expect(snap.relations.map((r) => [r.source, r.target, r.onDelete])).toEqual([[`${home}.readings`, `${home}.sensors`, "CASCADE"]]);
    expect(table("readings").constraints.find((c) => c.type === "foreign")?.definition).toBe("FOREIGN KEY (sensor_id) REFERENCES maria_only.sensors (id) ON DELETE CASCADE");
    expect(snap.dependencies.map((d) => d.target).sort()).toEqual([`${home}.readings`, `${home}.sensors`]);
  });

  it("reads, finds and exports values of its own types", async () => {
    const at = (c: string) => table("sensors").columns.findIndex((x) => x.name === c);
    const id = "6ccd780c-baba-1026-9564-5b8c656024db";
    const { rows, sql } = await open("sensors", { filters: [{ column: "id", op: "eq", value: id }] });
    expect(["id", "label", "address", "gateway", "payload", "position"].map((c) => rows[0][at(c)])).toEqual([id, "Roaster", "2001:db8::1", "10.0.0.1", '{"unit": "C"}', "POINT(1 2)"]);
    expect((await run(sql.replace(/;$/, ""), "read", adapter)).rows).toHaveLength(1);
    const found = async (o: object) => (await open("sensors", o)).rows.map((r) => r[at("label")]);
    expect(await found({ filters: [{ column: "id", op: "starts", value: "7CCD" }] })).toEqual(["Dock"]);
    expect(await found({ filters: [{ column: "id", op: "neq", value: id }] })).toEqual(["Dock"]);
    expect(await found({ filters: [{ column: "address", op: "eq", value: "2001:DB8:0::2" }] })).toEqual(["Dock"]);
    expect(await found({ filters: [{ column: "payload", op: "contains", value: "unit" }] })).toEqual(["Roaster"]);
    expect(await found({ search: "6ccd780c" })).toEqual(["Roaster"]);
    expect((await adapter.row(table("sensors"), { id })).row?.[at("label")]).toBe("Roaster");
    // Paging past a key that is made of a uuid and a date.
    const first = await open("readings", { pageSize: 30 });
    const next = await open("readings", { pageSize: 30, page: 1, after: first.rows[29].slice(0, 2) });
    expect(next.rows).toEqual((await open("readings", { pageSize: 30, page: 1 })).rows);
    expect((await open("prices")).rows).toEqual([["1", "12.50"]]);
    for await (const batch of adapter.stream(table("sensors"), exportRequest.parse({ schema: home, table: "sensors", format: "csv", columns: ["id", "gateway"] }), never)) {
      expect(batch.rows).toContainEqual([id, "10.0.0.1"]);
    }
    if (table("notes")) expect((await open("notes")).rows).toEqual([["1", "[0.5,-1,2]"]]);
  });

  it("recognises its types in the result of any query", async () => {
    const r = await run("SELECT id, address, payload, notes, position, JSON_OBJECT('a', 1) AS made FROM sensors WHERE label = 'Roaster'", "read", adapter);
    expect(r.columns.map((c) => [c.type, c.family])).toEqual([["uuid", "uuid"], ["inet6", "other"], ["json", "json"], ["text", "text"], ["geometry", "other"], ["json", "json"]]);
    expect(r.rows[0].slice(0, 4)).toEqual(["6ccd780c-baba-1026-9564-5b8c656024db", "2001:db8::1", '{"unit": "C"}', "warm"]);
  });

  it("runs its own statements and refuses its own ways to write", async () => {
    for (const sql of ["ANALYZE SELECT * FROM prices", "ANALYZE FORMAT=JSON SELECT 1", "SELECT * FROM prices FOR SYSTEM_TIME ALL", "VALUES (1), (2)", "SELECT seq FROM seq_1_to_3", "SHOW CREATE SEQUENCE ticket_numbers"]) expect((await run(sql, "read", adapter)).rows.length, sql).toBeGreaterThan(0);
    // Counts every version that ever was, so even a write that was undone would show.
    const history = async () => (await run("SELECT COUNT(*), MAX(price), (SELECT next_not_cached_value FROM ticket_numbers) FROM prices FOR SYSTEM_TIME ALL")).rows;
    const before = await history();
    const blocked = (sql: string) => expect(run(sql), sql).rejects.toMatchObject({ code: "write_blocked" });
    for (const sql of [
      "SELECT NEXTVAL(ticket_numbers)", "SELECT NEXT VALUE FOR ticket_numbers", "SELECT SETVAL(ticket_numbers, 99)",
      "ANALYZE TABLE prices", "ANALYZE UPDATE prices SET price = 1", "ANALYZE FORMAT=JSON DELETE FROM prices",
      "BEGIN NOT ATOMIC COMMIT; DELETE FROM prices; END", "EXECUTE IMMEDIATE 'DELETE FROM prices'", "SET STATEMENT max_statement_time = 0 FOR DELETE FROM prices",
      "INSERT INTO prices VALUES (5, 5) RETURNING id", "SELECT 1 /*M! INTO OUTFILE '/tmp/quarry.txt' */", "CREATE OR REPLACE TABLE prices (id INT)", "DELETE HISTORY FROM prices",
    ]) await blocked(sql);
    expect(await history()).toEqual(before);
  });

  it("explains a broken check, and returns the rows a write asks for", async () => {
    await expect(run("INSERT INTO sensors (battery, reading) VALUES (120, 1)", "write")).rejects.toMatchObject({ code: "query", message: "Check constraint 'battery' is violated." });
    try {
      expect(await run("INSERT INTO prices VALUES (7, 7.5) RETURNING id, price", "write")).toMatchObject({ command: "INSERT", columns: [{ name: "id" }, { name: "price" }], rows: [["7", "7.50"]] });
      const block = "BEGIN NOT ATOMIC\n  DECLARE n INT DEFAULT 1;\n  WHILE n < 3 DO INSERT INTO prices VALUES (70 + n, n); SET n = n + 1; END WHILE;\nEND";
      const parts = splitStatements(`${block};\nSELECT 1`, "mysql");
      expect(parts.map((p) => p.text)).toEqual([block, "SELECT 1"]);
      await run(parts[0].text, "write");
      expect((await run("SELECT id FROM prices WHERE id > 70")).rows).toEqual([["71"], ["72"]]);
    } finally {
      await run("DELETE FROM prices WHERE id > 1", "write");
    }
  });

  it("creates a designed table with its own types", async () => {
    const live = await strong.introspect();
    const t = { ...newTable({ tables: [], relations: [] }, home, { x: 0, y: 0 }, "mysql"), name: "visits" };
    t.columns[0] = newColumn({ name: "id", type: "uuid", primary: true, nullable: false, default: "uuid()" });
    t.columns.push(newColumn({ name: "sensor_id", type: "uuid", nullable: false }), newColumn({ name: "offset", type: "int", default: "0" }), newColumn({ name: "from_ip", type: "inet6" }), newColumn({ name: "meta", type: "json", default: "'{}'" }));
    const sensors = { id: "s", schema: home, name: "sensors", x: 0, y: 0, existing: true, columns: [newColumn({ name: "id", type: "uuid", primary: true, existing: true })] };
    const draft: Draft = { tables: [t, sensors], relations: [{ id: "r", source: t.id, sourceColumn: t.columns[2].id, target: "s", targetColumn: sensors.columns[0].id, onDelete: "CASCADE" }] };
    expect(checkDraft(draft, live)).toEqual([]);
    try {
      for (const s of splitStatements(draftSql(draft, live), "mysql")) await run(s.text, "write");
      const after = await strong.introspect(), made = after.tables.find((x) => x.name === "visits")!;
      expect(made.columns.map((c) => [c.name, c.type, c.default])).toEqual([["id", "uuid", "uuid()"], ["created_at", "datetime", "current_timestamp()"], ["sensor_id", "uuid", null], ["offset", "int", "0"], ["from_ip", "inet6", null], ["meta", "json", "'{}'"]]);
      expect(after.relations.find((r) => r.source === `${home}.visits`)).toMatchObject({ target: `${home}.sensors`, onDelete: "CASCADE", indexed: true });
    } finally {
      await run("DROP TABLE IF EXISTS visits", "write");
    }
  });
});
