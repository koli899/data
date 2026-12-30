import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, linkSync, mkdirSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DatabaseAdapter } from "@/server/adapters/types";
import { ask, never, testServer } from "./sqlite-files";

const server = testServer();
const { listFiles, locate } = await import("@/server/adapters/sqlite/files");
afterAll(() => server.remove());

const SHOP = "CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL); INSERT INTO items (name) VALUES ('a'), ('b'), ('c');";
/** Counts for as long as it's allowed to. */
const ENDLESS = "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT count(*) FROM n";

describe("which files open", () => {
  const secret = path.join(server.root, "secret.db");
  beforeAll(() => {
    server.make("shop.db", SHOP);
    server.make("deep/er/shop.sqlite3", SHOP);
    server.make("empty.db");
    server.make("..odd.db", SHOP);
    for (const file of [secret, path.join(server.data, "quarry.db"), path.join(server.root, "files-next-door.db")]) { const db = new Database(file); db.exec(SHOP); db.close(); }
    symlinkSync(secret, path.join(server.folder, "link.db"));
    symlinkSync(server.root, path.join(server.folder, "up"));
    symlinkSync(path.join(server.folder, "shop.db"), path.join(server.folder, "alias.db"));
    linkSync(path.join(server.data, "quarry.db"), path.join(server.folder, "hard.db"));
    writeFileSync(path.join(server.folder, "notes.db"), "Not a database, only a text file with a misleading name.");
    mkdirSync(path.join(server.folder, "folder.db"));
  });

  it("finds files in the folder, however the path is written", async () => {
    for (const name of ["shop.db", " shop.db ", "./shop.db", "deep/../shop.db", "/shop.db", path.join(server.folder, "shop.db"), "alias.db"]) expect(await locate(name), name).toMatchObject({ name: "shop.db", file: path.join(server.folder, "shop.db") });
    expect(await locate("deep/er/shop.sqlite3")).toMatchObject({ name: "deep/er/shop.sqlite3" });
    expect(await locate("..odd.db")).toMatchObject({ name: "..odd.db" });
  });

  it("refuses everything outside it, with the same answer whether or not it exists", async () => {
    const answers = new Set<string>();
    for (const name of ["../secret.db", "../nope.db", "deep/../../secret.db", "../files-next-door.db", "../data/quarry.db", "link.db", "up/secret.db", "hard.db"]) {
      const error = await locate(name).then(() => null, (e) => e);
      expect(error, name).toMatchObject({ state: "file_outside" });
      answers.add(error.message);
    }
    expect(answers.size).toBe(1);
    // These are looked for inside the folder, as if it were the whole disk, and aren't there.
    for (const name of [secret, "/etc/passwd", path.join(server.data, "quarry.db")]) await expect(locate(name), name).rejects.toMatchObject({ state: "file_missing" });
    await expect(locate("shop.db\0.txt")).rejects.toMatchObject({ state: "file_missing" });
  });

  it("never opens the app's own database, even when the folder is set to where it is", async () => {
    const wide = { dataDir: server.data, sqliteDir: server.root };
    await expect(locate("data/quarry.db", wide)).rejects.toMatchObject({ state: "file_outside" });
    await expect(locate("quarry.db", { ...wide, sqliteDir: server.data })).rejects.toMatchObject({ state: "file_outside" });
    expect((await listFiles(wide)).files.map((f) => f.name)).toEqual(expect.arrayContaining(["secret.db", "files/shop.db"]));
    expect(JSON.stringify(await listFiles(wide))).not.toContain("quarry.db");
  });

  it("lists only what would open", async () => {
    const { files, more } = await listFiles();
    expect(files.map((f) => f.name).sort()).toEqual(["..odd.db", "deep/er/shop.sqlite3", "empty.db", "shop.db", "shop.db"]);
    expect(more).toBe(false);
  });

  it("names what's wrong with a file, without showing where it is", async () => {
    const say = async (name: string) => server.open(name).then((a) => a.probe(), (e) => ({ state: e.state, message: e.message }));
    expect(await say("nope.db")).toMatchObject({ state: "file_missing" });
    expect(await say("notes.db")).toMatchObject({ state: "file_unreadable" });
    expect(await say("folder.db")).toMatchObject({ state: "file_unreadable" });
    server.make("damaged.db", SHOP);
    writeFileSync(path.join(server.folder, "damaged.db"), Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.alloc(8176, 7)]));
    expect(await say("damaged.db")).toMatchObject({ state: "file_unreadable" });
    if (process.getuid?.() !== 0) {
      server.make("private.db", SHOP);
      chmodSync(path.join(server.folder, "private.db"), 0);
      expect(await say("private.db")).toMatchObject({ state: "file_unreadable", message: expect.stringContaining("permissions") });
    }
    for (const name of ["nope.db", "notes.db", "damaged.db", "../secret.db"]) expect((await say(name)).message).not.toContain(server.root);
    expect(await say("shop.db")).toMatchObject({ state: "connected", version: expect.stringMatching(/^3\.\d+\.\d+$/), encrypted: null, canWrite: null });
    expect(await say("empty.db")).toMatchObject({ state: "connected" });
  });

  it("notices when a file is swapped for a link after it was opened once", async () => {
    server.make("swap.db", SHOP);
    const adapter = await server.open("swap.db");
    expect(await adapter.probe()).toMatchObject({ state: "connected" });
    rmSync(path.join(server.folder, "swap.db"));
    symlinkSync(secret, path.join(server.folder, "swap.db"));
    expect(await adapter.probe()).toMatchObject({ state: "file_outside" });
    await expect(adapter.execute(ask("SELECT * FROM items"), never)).rejects.toMatchObject({ state: "file_outside" });
  });
});

describe("what may run", () => {
  let adapter: DatabaseAdapter;
  const read = (sql: string) => adapter.execute(ask(sql), never);
  const write = (sql: string, extra = {}) => adapter.execute(ask(sql, { mode: "write", confirmed: true, ...extra }), never);
  const refused = (run: Promise<unknown>, sql: string) => expect(run, sql).rejects.toMatchObject({ code: expect.stringMatching(/^(write_blocked|query)$/) });
  const other = path.join(server.root, "other.db"), made = path.join(server.root, "made.db");
  beforeAll(async () => {
    server.make("rules.db", `${SHOP} CREATE VIEW where_am_i AS SELECT * FROM pragma_database_list;`);
    const db = new Database(other); db.exec("CREATE TABLE hidden (v TEXT); INSERT INTO hidden VALUES ('private')"); db.close();
    adapter = await server.open("rules.db");
  });

  it("refuses every way of writing in read mode", async () => {
    for (const sql of [
      "DELETE FROM items", "SELECT 1; DELETE FROM items", "CREATE TABLE zz (a)", "DROP TABLE items", "UPDATE items SET name = 'x' RETURNING id", "REPLACE INTO items VALUES (1, 'x')",
      "WITH d AS (SELECT 1) DELETE FROM items", "WITH d AS (SELECT 1) INSERT INTO items (name) SELECT 'x' FROM d RETURNING *", "/* a */ DELETE FROM items", "SELECT 1 /* ; */; DROP TABLE items; -- ",
      "VACUUM", `VACUUM INTO '${made}'`, `ATTACH '${other}' AS o`, `ATTACH '${made}' AS o`, "DETACH main", "REINDEX", "ANALYZE", "BEGIN", "COMMIT", "SAVEPOINT a",
      "PRAGMA journal_mode = WAL", "PRAGMA user_version = 7", "PRAGMA writable_schema = ON", "PRAGMA query_only = OFF", "PRAGMA wal_checkpoint(TRUNCATE)", "PRAGMA application_id(5)", "PRAGMA optimize",
      `EXPLAIN SELECT 1; ATTACH '${other}' AS o`, "SELECT load_extension('x')", "SELECT writefile('/tmp/query.txt', 'x')", "SELECT readfile('/etc/passwd')", "SELECT fts3_tokenizer('simple', x'00')",
    ]) await refused(read(sql), sql);
    expect((await read("SELECT count(*) FROM items")).rows).toEqual([["3"]]);
    expect(existsSync(made)).toBe(false);
  });

  it("isn't fooled by quotes and comments, because SQLite itself is asked too", async () => {
    const { SqliteExecutor } = await import("@/server/adapters/sqlite/executor");
    const raw = new SqliteExecutor("rules.db");
    // Straight to the helper process, past the scanner.
    for (const sql of ["DELETE FROM items", `ATTACH '${other}' AS o`, `VACUUM INTO '${made}'`, "UPDATE items SET name = 'x' RETURNING id", "PRAGMA user_version = 7", "BEGIN"]) {
      await expect(raw.session({ timeoutMs: 5_000, mode: "read" }, (s) => s.run(sql, 10, 100)), sql).rejects.toBeDefined();
    }
    for (const sql of [`ATTACH '${other}' AS o`, `VACUUM INTO '${made}'`, `/**/ vacuum main into '${made}'`]) {
      await expect(raw.session({ timeoutMs: 5_000, mode: "write" }, (s) => s.run(sql, 10, 100)), sql).rejects.toMatchObject({ code: "STATEMENT_REFUSED" });
    }
    expect(existsSync(made)).toBe(false);
  });

  it("keeps other files and paths out of reach in write mode too", async () => {
    for (const sql of [`ATTACH '${other}' AS o`, `ATTACH '${made}' AS o`, `VACUUM INTO '${made}'`, `vacuum main into '${made}'`, "PRAGMA database_list", "SELECT file FROM pragma_database_list", 'PRAGMA "database_list"', "SELECT 1; SELECT 2", "BEGIN", "ROLLBACK", "PRAGMA foreign_keys = OFF"]) await refused(write(sql), sql);
    expect(existsSync(made)).toBe(false);
    expect(readdirSync(server.root).sort()).not.toContain("made.db");
    // A view in the file can't be used to ask either.
    const shown = await read("SELECT * FROM where_am_i").then((r) => JSON.stringify(r.rows), (e) => e.message);
    expect(shown).not.toContain(server.root);
    expect(JSON.stringify(await adapter.introspect())).not.toContain(server.root);
  });

  it("writes in write mode, one statement at a time, with foreign keys checked", async () => {
    expect(await write("CREATE TABLE notes (id INTEGER PRIMARY KEY, item INTEGER REFERENCES items (id), body TEXT CHECK (body <> ''))")).toMatchObject({ command: "CREATE", affected: null, rows: [] });
    expect(await write("INSERT INTO notes (item, body) VALUES (1, 'x'), (2, 'y')")).toMatchObject({ command: "INSERT", affected: 2 });
    expect(await write("UPDATE notes SET body = 'z' WHERE item = 1 RETURNING id, body")).toMatchObject({ rows: [["1", "z"]], affected: 1 });
    expect(await write("WITH a AS (SELECT 3 AS i) INSERT INTO notes (item) SELECT i FROM a")).toMatchObject({ affected: 1 });
    await expect(write("INSERT INTO notes (item) VALUES (99)")).rejects.toMatchObject({ code: "query", message: "A foreign key would point to a row that doesn't exist." });
    await expect(write("INSERT INTO notes (body) VALUES ('')")).rejects.toMatchObject({ code: "query", message: expect.stringContaining("body <> ''") });
    await expect(write("INSERT INTO items (id, name) VALUES (1, 'x')")).rejects.toMatchObject({ message: "Another row already has this value in items.id." });
    await expect(write("INSERT INTO items (id) VALUES (50)")).rejects.toMatchObject({ message: "items.name can't be empty." });
    expect(await write("CREATE TRIGGER loud AFTER INSERT ON notes BEGIN SELECT 1; UPDATE notes SET body = upper(new.body) WHERE id = new.id; END")).toMatchObject({ command: "CREATE" });
    await write("INSERT INTO notes (body) VALUES ('quiet')");
    expect((await read("SELECT body FROM notes ORDER BY id DESC LIMIT 1")).rows).toEqual([["QUIET"]]);
    expect(await write("DELETE FROM notes")).toMatchObject({ affected: 4 });
    expect(await write("VACUUM")).toMatchObject({ command: "VACUUM" });
    await write("DROP TABLE notes");
    // A setting is gone with the statement that made it.
    await write("PRAGMA case_sensitive_like = ON").catch(() => {});
    expect((await read("SELECT 'A' LIKE 'a'")).rows).toEqual([["1"]]);
  });
});

describe("time limits and accidents", () => {
  it("stops a query that runs too long, and one that's cancelled, and goes on afterwards", async () => {
    server.make("time.db", SHOP);
    const adapter = await server.open("time.db");
    const started = Date.now();
    await expect(adapter.execute(ask(ENDLESS, { timeoutMs: 1000 }), never)).rejects.toMatchObject({ code: "timeout" });
    expect(Date.now() - started).toBeLessThan(3_000);
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 200);
    const cancelled = Date.now();
    await expect(adapter.execute(ask(ENDLESS), abort.signal)).rejects.toMatchObject({ code: "cancelled" });
    expect(Date.now() - cancelled).toBeLessThan(2_000);
    await expect(adapter.execute(ask("SELECT 1"), AbortSignal.abort())).rejects.toMatchObject({ code: "cancelled" });
    expect((await adapter.execute(ask("SELECT count(*) FROM items"), never)).rows).toEqual([["3"]]);
  });

  it("keeps answering the server while a query runs, and lets a few run side by side", async () => {
    server.make("busy.db", SHOP);
    const adapter = await server.open("busy.db");
    let ticks = 0;
    const timer = setInterval(() => ticks++, 20);
    const slow = [1, 2].map(() => adapter.execute(ask(ENDLESS, { timeoutMs: 1500 }), never).catch((e) => e.code));
    const quick = await Promise.all(Array.from({ length: 8 }, (_, n) => adapter.execute(ask(`SELECT ${n}`), never).then((r) => r.rows[0][0])));
    expect(quick).toEqual(["0", "1", "2", "3", "4", "5", "6", "7"]);
    expect(await Promise.all(slow)).toEqual(["timeout", "timeout"]);
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(30);
  });

  it("gives up waiting without blocking whoever waits behind", async () => {
    server.make("line.db", SHOP);
    const adapter = await server.open("line.db");
    const busy = [1, 2, 3].map(() => adapter.execute(ask(ENDLESS, { timeoutMs: 1000 }), never).catch((e) => e.code));
    await new Promise((r) => setTimeout(r, 200));
    const abort = new AbortController();
    const impatient = adapter.execute(ask("SELECT 1"), abort.signal).catch((e) => e.code), patient = adapter.execute(ask("SELECT 2"), never);
    abort.abort();
    expect(await impatient).toBe("cancelled");
    expect((await patient).rows).toEqual([["2"]]);
    expect(await Promise.all(busy)).toEqual(["timeout", "timeout", "timeout"]);
  });

  for (const journal of ["DELETE", "WAL"]) {
    it(`undoes a change that was cut off halfway (${journal})`, async () => {
      const name = server.make(`cut-${journal}.db`, `PRAGMA journal_mode = ${journal}; ${SHOP}`);
      const adapter = await server.open(name);
      const endless = "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) INSERT INTO items (name) SELECT hex(randomblob(400)) FROM n";
      await expect(adapter.execute(ask(endless, { mode: "write", confirmed: true, timeoutMs: 1500 }), never)).rejects.toMatchObject({ code: "timeout" });
      expect((await adapter.execute(ask("SELECT count(*) FROM items"), never)).rows).toEqual([["3"]]);
      expect((await adapter.execute(ask("PRAGMA integrity_check"), never)).rows).toEqual([["ok"]]);
      expect(await adapter.execute(ask("INSERT INTO items (name) VALUES ('d')", { mode: "write", confirmed: true }), never)).toMatchObject({ affected: 1 });
    });
  }

  it("reads next to a program that writes, and says so when it can't", async () => {
    const files = [server.make("live-wal.db", `PRAGMA journal_mode = WAL; ${SHOP}`), server.make("live.db", SHOP)];
    // A program of its own: locks on a file belong to a process, and this one opens the file too.
    const script = `const D = require("better-sqlite3"), open = process.argv.slice(1).map((f) => new D(f)); for (const db of open) db.exec("BEGIN EXCLUSIVE; INSERT INTO items (name) VALUES ('new')"); console.log("ready"); process.stdin.once("data", () => { for (const db of open) { db.exec("COMMIT"); db.close(); } process.exit(); });`;
    const writer = spawn(process.execPath, ["-e", script, ...files.map((f) => path.join(server.folder, f))], { stdio: ["pipe", "pipe", "inherit"] });
    await once(writer.stdout, "data");
    const count = async (name: string) => (await (await server.open(name)).execute(ask("SELECT count(*) FROM items"), never)).rows[0][0];
    expect(await count(files[0])).toBe("3");
    await expect(count(files[1])).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("Another program") });
    writer.stdin.write("done");
    await once(writer, "exit");
    expect([await count(files[0]), await count(files[1])]).toEqual(["4", "4"]);
  });

  it("leaves the file as it was after reading", async () => {
    const name = server.make("still.db", SHOP), at = path.join(server.folder, name), before = statSync(at);
    const adapter = await server.open(name);
    await adapter.introspect();
    await adapter.execute(ask("SELECT * FROM items"), never);
    const after = statSync(at);
    expect([after.mtimeMs, after.size]).toEqual([before.mtimeMs, before.size]);
    expect(readdirSync(server.folder).filter((f) => f.startsWith("still"))).toEqual(["still.db"]);
  });

  it("says when the server may read a file but not change it", async () => {
    if (process.getuid?.() === 0) return;
    const name = server.make("read-only.db", SHOP);
    chmodSync(path.join(server.folder, name), 0o444);
    const adapter = await server.open(name);
    expect((await adapter.execute(ask("SELECT count(*) FROM items"), never)).rows).toEqual([["3"]]);
    await expect(adapter.execute(ask("DELETE FROM items", { mode: "write", confirmed: true }), never)).rejects.toMatchObject({ code: "write_blocked", message: expect.stringContaining("permissions") });
  });
});

describe("saved connections", () => {
  type Services = typeof import("@/server/services/connections");
  let services: Services, stored: (id: string) => { password: string };
  const file = { name: "Shop", engine: "sqlite", host: "db.example.com", port: 5432, database: "kept.db", username: "ana", password: "typed-by-mistake", sslMode: "prefer", color: 1, allowWrites: false } as const;
  const server2 = { ...file, name: "Crm", engine: "postgres", database: "crm", password: "hunter2" } as const;
  beforeAll(async () => {
    // The app's own database gets its real tables here instead of the stand-in from above.
    rmSync(path.join(server.data, "quarry.db"));
    rmSync(path.join(server.folder, "hard.db"));
    server.make("kept.db", SHOP);
    const { db } = await import("@/server/db/client"), { users, connections } = await import("@/server/db/schema"), { open } = await import("@/server/security/crypto"), { eq } = await import("drizzle-orm");
    services = await import("@/server/services/connections");
    db().insert(users).values({ id: "ana", email: "ana@example.com", name: "Ana", passwordHash: "x" }).run();
    stored = (id) => JSON.parse(open(db().select().from(connections).where(eq(connections.id, id)).get()!.secret, id));
  });

  it("keeps no address and no password for a file", async () => {
    const made = services.createConnection("ana", file);
    expect(made).toMatchObject({ engine: "sqlite", database: "kept.db", host: "", port: 0, username: "", sslMode: "disable" });
    expect(stored(made.id).password).toBe("");
    expect(await services.checkConnection("ana", made.id)).toMatchObject({ state: "connected" });
    expect(await services.updateConnection("ana", made.id, { name: "Till", host: "elsewhere" })).toMatchObject({ name: "Till", host: "", database: "kept.db" });
    await expect(services.updateConnection("ana", made.id, { database: "" })).rejects.toMatchObject({ code: "invalid", extra: { fields: { database: "Choose a file" } } });
  });

  it("forgets the password when a connection becomes a file, and asks for one on the way back", async () => {
    const made = services.createConnection("ana", server2);
    expect(stored(made.id).password).toBe("hunter2");
    expect(await services.updateConnection("ana", made.id, { engine: "sqlite", database: "kept.db" })).toMatchObject({ engine: "sqlite", host: "" });
    expect(stored(made.id).password).toBe("");
    await expect(services.updateConnection("ana", made.id, { engine: "postgres" })).rejects.toMatchObject({ extra: { fields: { host: "Enter a host", username: "Enter a username" } } });
    await expect(services.updateConnection("ana", made.id, { engine: "postgres", host: "db.example.com", port: 5432, username: "ana", database: "crm" })).rejects.toMatchObject({ extra: { fields: { password: expect.any(String) } } });
  });

  it("tests a file without saving it, and opens a neighbour as a connection of its own", async () => {
    const { name: _name, ...settings } = file;
    expect(await services.testSettings("ana", settings)).toMatchObject({ state: "connected" });
    expect(await services.testSettings("ana", { ...settings, database: "../data/quarry.db" })).toMatchObject({ state: "file_outside" });
    const [first] = services.listConnections("ana").filter((c) => c.engine === "sqlite");
    const next = await services.cloneForDatabase("ana", first.id, "shop.db");
    expect(next).toMatchObject({ engine: "sqlite", database: "shop.db", name: "shop.db", allowWrites: false });
    expect((await services.cloneForDatabase("ana", first.id, "shop.db")).id).toBe(next.id);
    // Someone else's connection doesn't exist for you.
    await expect(services.checkConnection("bob", first.id)).rejects.toMatchObject({ code: "not_found" });
  });
});
