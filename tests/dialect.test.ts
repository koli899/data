import { describe, expect, it } from "vitest";
import { complete, tablesInScope } from "@/features/sql/completion";
import { readableView } from "@/server/adapters/mysql";
import { connectionInput, parseConnectionUrl, placeOf } from "@/shared/connection";
import { checkDraft, draftSql, newColumn, newTable, typesFor, type Draft } from "@/shared/design";
import type { ColumnMeta, DatabaseSnapshot, TableMeta } from "@/shared/metadata";
import { classify, qualified, quoteIdent, quoteText, redactSecrets, splitStatements, stripComments } from "@/shared/sql";

const split = (sql: string) => splitStatements(sql, "mysql").map((s) => s.text);
const kind = (sql: string) => classify(sql, "mysql");

describe("reading MySQL scripts", () => {
  it("knows its comments and strings", () => {
    expect(split("SELECT 1; # not; this\nSELECT 'it\\'s; one', \"a;b\", `c;d`; -- nor; this\nSELECT 5--3;")).toEqual(["SELECT 1", "# not; this\nSELECT 'it\\'s; one', \"a;b\", `c;d`", "-- nor; this\nSELECT 5--3"]);
    // Block comments don't nest here, unlike in PostgreSQL.
    expect(split("/* a /* b */ SELECT 1; SELECT 2")).toHaveLength(2);
    expect(split("SELECT '\\\\'; SELECT 2")).toEqual(["SELECT '\\\\'", "SELECT 2"]);
    expect(split("# only a comment\n;;")).toEqual([]);
    expect(stripComments("SELECT 1 # x\n, '#y'", "mysql")).toBe("SELECT 1  \n, '#y'");
  });

  it("keeps a routine whole, with or without DELIMITER", () => {
    const body = "CREATE PROCEDURE p()\nBEGIN\n  DECLARE n INT;\n  IF n > 1 THEN SELECT CASE n WHEN 1 THEN 2 END; END IF;\n  CASE n WHEN 1 THEN SELECT 1; END CASE;\n  WHILE n > 0 DO SET n = n - 1; END WHILE;\n  BEGIN SELECT 'end;'; END;\nEND";
    expect(split(`${body};\nSELECT 1;`)).toEqual([body, "SELECT 1"]);
    const script = `SELECT 0;\nDELIMITER $$\n${body}$$\ndelimiter ;\nSELECT 1; SELECT 2`;
    const parts = splitStatements(script, "mysql");
    expect(parts.map((p) => p.text)).toEqual(["SELECT 0", body, "SELECT 1", "SELECT 2"]);
    for (const p of parts) expect(script.slice(p.start, p.end)).toBe(p.text);
    // What the editor cut out is checked again by the server, on its own.
    expect(split(parts[1].text)).toEqual([body]);
    expect(split("BEGIN; UPDATE t SET a = 1; COMMIT;")).toHaveLength(3);
    expect(split("SELECT CASE WHEN a THEN 1 END FROM t; SELECT 2")).toHaveLength(2);
    expect(split("CREATE TRIGGER x BEFORE INSERT ON t FOR EACH ROW SET NEW.a = 1; SELECT 2")).toHaveLength(2);
  });

  it("tells reading from writing", () => {
    for (const sql of ["SELECT 1", "(SELECT 1) UNION (SELECT 2)", "WITH a AS (SELECT 1) SELECT * FROM a", "TABLE t", "SHOW CREATE TABLE t", "DESCRIBE t", "desc t", "EXPLAIN DELETE FROM t", "SELECT 'x INTO OUTFILE y'", "SELECT `into` FROM t", "SELECT REPLACE(a, 'b', 'c'), INSERT(a, 1, 1, 'x') FROM t"]) expect(kind(sql).readOnly, sql).toBe(true);
    for (const sql of ["DELETE FROM t", "REPLACE INTO t VALUES (1)", "SELECT 1 INTO OUTFILE '/tmp/x'", "SELECT 1 INTO @a", "TABLE t INTO DUMPFILE 'x'", "SELECT * FROM t FOR UPDATE", "SELECT * FROM t LOCK IN SHARE MODE", "SELECT * FROM t FOR SHARE", "WITH a AS (SELECT 1) UPDATE t SET b = 1", "CALL p()", "DO SLEEP(1)", "SET @a = 1", "HANDLER t OPEN", "SELECT 1 /*!99999 ' */ INTO OUTFILE '/tmp/x'", "/*!50000 DROP TABLE t */", "EXPLAIN ANALYZE DELETE FROM t", "KILL 5", ""]) expect(kind(sql).readOnly, sql).toBe(false);
    expect(kind("SELECT 1").cursorable).toBe(true);
    expect(kind("SHOW TABLES").cursorable).toBe(false);
    expect(kind("DELETE FROM t").destructive).toBe(true);
    expect(kind("DELETE FROM t WHERE a = 1 # where").destructive).toBe(false);
    expect(kind("/*!40000 DROP TABLE t */").destructive).toBe(true);
  });

  it("reads MariaDB's own statements", () => {
    for (const sql of ["ANALYZE SELECT * FROM t", "analyze format=json select 1", "ANALYZE (SELECT 1)", "ANALYZE WITH a AS (SELECT 1) SELECT * FROM a", "SELECT * FROM t FOR SYSTEM_TIME ALL"]) expect(kind(sql).readOnly, sql).toBe(true);
    // ANALYZE TABLE commits, which would end the read-only transaction.
    for (const sql of ["ANALYZE TABLE t", "ANALYZE LOCAL TABLE t", "ANALYZE UPDATE t SET a = 1", "ANALYZE FORMAT=JSON DELETE FROM t", "ANALYZE WITH a AS (SELECT 1) DELETE FROM t", "ANALYZE SELECT 1 INTO @a", "BEGIN NOT ATOMIC DELETE FROM t; END", "EXECUTE IMMEDIATE 'DELETE FROM t'", "SET STATEMENT max_statement_time = 1 FOR DELETE FROM t", "SELECT 1 /*M!100500 INTO @a */"]) expect(kind(sql).readOnly, sql).toBe(false);
    const block = "BEGIN NOT ATOMIC\n  IF 1 = 1 THEN DELETE FROM t; END IF;\nEND";
    expect(split(`${block};\nSELECT 1`)).toEqual([block, "SELECT 1"]);
    expect(["offset", "returning", "current_role", "value"].map((n) => quoteIdent(n, "mysql"))).toEqual(["`offset`", "`returning`", "`current_role`", "value"]);
  });

  it("isn't fooled about where a comment starts", () => {
    // To the server these characters are part of a name, so what follows them runs.
    for (const gap of ["\u00a0", "\u2003", "\u3000", "\ufeff", "\u2028"]) expect(kind(`SELECT 1 --${gap} INTO @x FROM t`).readOnly, JSON.stringify(gap)).toBe(false);
    // And these do start a comment, so the quote behind them doesn't open a string.
    for (const gap of [" ", "\t", "\u0001", "\u007f", "\r"]) expect(kind(`SELECT 1 --${gap}'\n INTO @x -- '`).readOnly, JSON.stringify(gap)).toBe(false);
    expect(kind("SELECT 1 -- INTO @x").readOnly).toBe(true);
  });

  it("quotes names and text", () => {
    expect(["orders", "Order_Items", "order", "RANK", "2fa", "a b", "we`ird"].map((n) => quoteIdent(n, "mysql"))).toEqual(["orders", "Order_Items", "`order`", "`RANK`", "`2fa`", "`a b`", "`we``ird`"]);
    expect(quoteText("it's \\ here", "mysql")).toBe("'it''s \\\\ here'");
  });

  it("hides passwords", () => {
    for (const sql of ["CREATE USER a IDENTIFIED BY 'hunter2'", "ALTER USER a IDENTIFIED WITH caching_sha2_password BY \"hunter2\"", "SET PASSWORD FOR 'a'@'%' = 'hunter2'", "CHANGE REPLICATION SOURCE TO SOURCE_PASSWORD='hunter2'", "ALTER USER a IDENTIFIED BY 'x' REPLACE 'hunter2'", "CREATE USER a IDENTIFIED BY 'hun\\'ter2 hunter2'", "CREATE USER a IDENTIFIED VIA ed25519 USING PASSWORD('hunter2')", "SET PASSWORD FOR a = PASSWORD(\"hunter2\")", "ALTER USER a IDENTIFIED VIA unix_socket OR mysql_native_password USING 'hunter2'", "CREATE SERVER s FOREIGN DATA WRAPPER mysql OPTIONS (PASSWORD 'hunter2')"]) {
      expect(redactSecrets(sql), sql).not.toContain("hunter2");
      expect(redactSecrets(sql)).toContain("'***'");
    }
    expect(redactSecrets("SELECT REPLACE('a', 'b', 'c')")).toBe("SELECT REPLACE('a', 'b', 'c')");
  });

  it("reads MySQL connection URLs", () => {
    expect(parseConnectionUrl("mysql://ana:p@ss@db.example.com/shop?ssl-mode=REQUIRED")).toMatchObject({ engine: "mysql", port: 3306, password: "p@ss", database: "shop", sslMode: "require" });
    const mode = (query: string) => parseConnectionUrl(`mysql://u:p@h/d?${query}`)?.sslMode;
    expect([mode("sslmode=VERIFY_IDENTITY"), mode("ssl-mode=DISABLED"), mode("ssl-mode=PREFERRED"), mode('ssl={"rejectUnauthorized":true}'), mode("charset=utf8mb4")]).toEqual(["verify-full", "disable", "prefer", "verify-full", null]);
  });
});

const column = (name: string, type = "int unsigned", over: Partial<ColumnMeta> = {}): ColumnMeta => ({ name, position: 1, type, family: "number", nullable: false, default: null, generated: null, identity: false, enumValues: null, comment: null, ...over });
const table = (schema: string, name: string, columns: ColumnMeta[]): TableMeta => ({ id: `${schema}.${name}`, schema, name, kind: "table", comment: null, rowEstimate: 10, sizeBytes: 0, indexBytes: 0, partitions: 0, columns, primaryKey: ["id"], indexes: [], constraints: [], junction: false });
const shop: DatabaseSnapshot = {
  engine: "mysql", version: "8.4.0", database: "shop", user: "a", sizeBytes: 0, isReplica: false, capturedAt: "", schemas: [{ name: "shop", comment: null }, { name: "Stock", comment: null }],
  tables: [table("shop", "Orders", [column("id"), column("group"), column("customer_id")]), table("shop", "customers", [column("id")]), table("Stock", "items", [column("id")])],
  relations: [{ id: "r", name: "r", source: "shop.Orders", sourceColumns: ["customer_id"], target: "shop.customers", targetColumns: ["id"], cardinality: "one-to-many", optional: false, onUpdate: "NO ACTION", onDelete: "NO ACTION", indexed: true }],
  dependencies: [], siblings: [{ name: "shop", sizeBytes: 0, current: true }, { name: "crm", sizeBytes: 0, current: false }],
};

describe("suggesting MySQL", () => {
  const labels = (sql: string) => complete(shop, sql, sql.length);
  it("names tables the way this database would", () => {
    const tables = labels("SELECT * FROM ").filter((s) => s.kind === "table");
    // The open database needs no prefix, the other one does.
    expect(tables.map((s) => s.insert)).toEqual(["Orders", "customers", "Stock.items"]);
    expect(complete(shop, "SELECT o. FROM `Orders` o", 9).map((s) => s.insert)).toEqual(["id", "`group`", "customer_id"]);
    expect(tablesInScope(shop, "SELECT * FROM `shop`.orders JOIN Stock.items i").map((s) => [s.alias, s.table.id])).toEqual([["Orders", "shop.Orders"], ["i", "Stock.items"]]);
  });
  it("offers foreign keys and MySQL's own functions", () => {
    expect(labels("SELECT * FROM Orders o JOIN customers c ON ")[0].insert).toBe("o.customer_id = c.id");
    const names = new Set(labels("SELECT ").map((s) => s.label));
    expect([names.has("GROUP_CONCAT"), names.has("IFNULL"), names.has("ILIKE"), names.has("string_agg")]).toEqual([true, true, false, false]);
  });
});

describe("designing for MySQL", () => {
  it("writes MySQL and checks its rules", () => {
    const t = newTable({ tables: [], relations: [] }, "crm", { x: 0, y: 0 }, "mysql");
    t.columns.push(newColumn({ name: "customer_id", type: "int" }), newColumn({ name: "slug", type: "text", unique: true }), newColumn({ name: "key", type: "enum('a','b''c')", default: "'a'" }), newColumn({ name: "doc", type: "json", default: "json_object()" }));
    const customers = { id: "c", schema: "shop", name: "customers", x: 0, y: 0, existing: true, columns: [newColumn({ name: "id", type: "int unsigned", primary: true, existing: true })] };
    const draft: Draft = { tables: [t, customers], relations: [{ id: "r", source: t.id, sourceColumn: t.columns[2].id, target: "c", targetColumn: customers.columns[0].id, onDelete: "CASCADE" }] };
    expect(draftSql(draft, shop)).toBe([
      "CREATE TABLE crm.new_table (\n  id bigint unsigned AUTO_INCREMENT PRIMARY KEY,\n  created_at datetime DEFAULT CURRENT_TIMESTAMP NOT NULL,\n  customer_id int,\n  slug text UNIQUE,\n  `key` enum('a','b''c') DEFAULT 'a',\n  doc json DEFAULT (json_object())\n);",
      "ALTER TABLE crm.new_table\n  ADD FOREIGN KEY (customer_id) REFERENCES shop.customers (id) ON DELETE CASCADE;",
    ].join("\n\n"));
    expect(checkDraft(draft, shop).map((p) => p.text)).toEqual([
      "new_table.slug is text, which can't be a key. Use a type with a length, such as varchar(255).",
      "new_table.customer_id is int, but customers.id is int unsigned. They must be the same type.",
    ]);
    const fresh = { ...t, schema: "brand new" };
    expect(draftSql({ tables: [fresh], relations: [] }, shop)).toMatch(/^CREATE DATABASE `brand new`;/);
    t.columns.push(newColumn({ name: "bad", type: "enum('a'); DROP TABLE x" }));
    expect(checkDraft({ tables: [t], relations: [] }, shop).map((p) => p.text)).toContain("new_table.bad needs a valid type.");
  });
});

describe("designing for MariaDB", () => {
  it("suggests only types this version has", () => {
    const extra = (engine: "mysql" | "mariadb", version: string) => typesFor({ engine, version }).filter((t) => t === "uuid" || t === "inet6");
    expect([extra("mysql", "9.7.4"), extra("mariadb", "10.6.20"), extra("mariadb", "10.11.2"), extra("mariadb", "12.3.4")]).toEqual([[], ["inet6"], ["uuid", "inet6"], ["uuid", "inet6"]]);
  });
});

describe("showing MySQL", () => {
  it("lays out a view's query without touching its text", () => {
    const stored = "CREATE ALGORITHM=UNDEFINED DEFINER=`a`@`%` SQL SECURITY DEFINER VIEW `v` AS select `p`.`id` AS `id`,sum(`i`.`n`) AS `n, from here`,extract(year from `p`.`at`) AS `y` from ((`p` join `i` on((`i`.`p` = `p`.`id`))) left join `l` on((`l`.`id` = 'x join y'))) where (`p`.`a` in (select 1 from `z`)) group by `p`.`id`,`y`";
    const shown = readableView(stored);
    expect(shown).toBe("select `p`.`id` AS `id`,\n  sum(`i`.`n`) AS `n, from here`,\n  extract(year from `p`.`at`) AS `y`\nfrom ((`p`\n  join `i` on((`i`.`p` = `p`.`id`)))\n  left join `l` on((`l`.`id` = 'x join y')))\nwhere (`p`.`a` in (select 1 from `z`))\ngroup by `p`.`id`, `y`;");
    expect(stored.replace(/\s/g, "")).toContain(shown.slice(0, -1).replace(/\s/g, ""));
  });
});

describe("reading SQLite scripts", () => {
  const parts = (sql: string) => splitStatements(sql, "sqlite").map((s) => s.text);
  const kindOf = (sql: string) => classify(sql, "sqlite");

  it("knows its comments and quotes", () => {
    expect(parts("SELECT 'it''s; one', \"a;b\", `c;d`, [e;f]; -- not; this\nSELECT 5--3;\n;")).toEqual(["SELECT 'it''s; one', \"a;b\", `c;d`, [e;f]", "-- not; this\nSELECT 5--3;"]);
    // A backslash is an ordinary character, and block comments don't nest.
    expect(parts("SELECT '\\'; SELECT 2")).toEqual(["SELECT '\\'", "SELECT 2"]);
    expect(parts("/* a /* b */ SELECT 1; SELECT 2")).toHaveLength(2);
    expect(stripComments("SELECT 1 -- x\n, '--y'", "sqlite")).toBe("SELECT 1  \n, '--y'");
  });

  it("keeps a trigger whole, whatever its columns are called", () => {
    const trigger = "CREATE TEMP TRIGGER t AFTER INSERT ON a BEGIN\n  UPDATE a SET end = CASE WHEN 1 THEN 2 END WHERE id = new.id; -- done; END\n  DELETE FROM b;\nEND";
    expect(parts(`SELECT 0; ${trigger}; SELECT 1`)).toEqual(["SELECT 0", trigger, "SELECT 1"]);
    expect(parts("CREATE TABLE trigger_log (a); BEGIN; COMMIT")).toHaveLength(3);
  });

  it("tells reading from writing", () => {
    for (const sql of ["SELECT 1", "VALUES (1)", "WITH a AS (SELECT replace('a', 'b', 'c')) SELECT * FROM a", "EXPLAIN DELETE FROM a", "EXPLAIN QUERY PLAN SELECT 1", "PRAGMA table_info(a)", "PRAGMA main.index_list('a')", "PRAGMA user_version", "/* x */ select 1"]) expect(kindOf(sql).readOnly, sql).toBe(true);
    for (const sql of ["INSERT INTO a VALUES (1)", "REPLACE INTO a VALUES (1)", "WITH a AS (SELECT 1) DELETE FROM b", "WITH a AS (SELECT 1) REPLACE INTO b SELECT * FROM a", "PRAGMA user_version = 1", "PRAGMA user_version(1)", "PRAGMA journal_mode", "PRAGMA table_info = a", "EXPLAIN PRAGMA journal_mode = WAL", "ATTACH 'x' AS y", "VACUUM", "BEGIN", "CREATE TABLE a (b)", "PRAGMA", ""]) expect(kindOf(sql).readOnly, sql).toBe(false);
    expect([kindOf("DELETE FROM a").destructive, kindOf("DELETE FROM a WHERE id = 1").destructive, kindOf("DROP TABLE a").destructive, kindOf("ALTER TABLE a DROP COLUMN b").destructive]).toEqual([true, false, true, true]);
  });

  it("quotes names only when needed", () => {
    expect(["orders", "Orders", "order", "two words", 'say "hi"', "2nd", "rowid"].map((n) => quoteIdent(n, "sqlite"))).toEqual(["orders", "Orders", '"order"', '"two words"', '"say ""hi"""', '"2nd"', '"rowid"']);
    expect(qualified("main", "orders", "sqlite")).toBe("orders");
    expect(quoteText("it's \\", "sqlite")).toBe("'it''s \\'");
  });

  it("reads names of files", () => {
    const file = (text: string) => { const p = parseConnectionUrl(text); return p && [p.engine, p.database, p.host, p.username, p.password].join("|"); };
    for (const [text, name] of [["sqlite:shop.db", "shop.db"], ["sqlite:///shop.db", "/shop.db"], ["sqlite3://data/shop.db", "data/shop.db"], ["file:./shop.db?mode=ro", "shop.db"], ["file://localhost/srv/shop.db", "/srv/shop.db"], ["./shop.sqlite3", "shop.sqlite3"], ["'/srv/my shop.db'", "/srv/my shop.db"], ["C:\\data\\shop.db", "C:\\data\\shop.db"], ["file:my%20shop.db", "my shop.db"], ["100%25 mine.db", "100%25 mine.db"]]) expect(file(text), text).toBe(`sqlite|${name}|||`);
    expect(parseConnectionUrl("postgres://u:p@h/shop.db")).toMatchObject({ engine: "postgres", database: "shop.db" });
    expect(parseConnectionUrl("shop")).toBeNull();
  });

  it("asks for a file where other engines need an address", () => {
    const base = { name: "Shop", engine: "sqlite", host: "", port: 0, database: "shop.db", username: "", password: "", sslMode: "disable" };
    const errors = (over: object) => Object.keys(connectionInput.safeParse({ ...base, ...over }).error?.flatten().fieldErrors ?? {}).sort();
    expect(errors({})).toEqual([]);
    expect(errors({ database: " " })).toEqual(["database"]);
    expect(errors({ engine: "postgres", database: "" })).toEqual(["database", "host", "port", "username"]);
    expect(placeOf({ ...base, engine: "sqlite" } as const)).toBe("shop.db");
  });
});

describe("suggesting SQLite", () => {
  const lite: DatabaseSnapshot = {
    ...shop, engine: "sqlite", version: "3.54.1", database: "shop.db", schemas: [{ name: "main", comment: null }], siblings: [],
    tables: [table("main", "Orders", [column("id"), column("group"), column("customer_id")]), table("main", "customers", [column("id")])],
    relations: [{ ...shop.relations[0], source: "main.Orders", target: "main.customers" }],
  };
  it("names tables without the schema and ignores capitals", () => {
    const items = complete(lite, "SELECT * FROM ", 14);
    expect(items.map((s) => [s.kind, s.insert, s.detail])).toEqual([["table", "Orders", "Table, 10 rows"], ["table", "customers", "Table, 10 rows"]]);
    expect(complete(lite, "SELECT O. FROM [orders] o", 9).map((s) => s.insert)).toEqual(["id", '"group"', "customer_id"]);
    expect(tablesInScope(lite, 'SELECT * FROM main.ORDERS JOIN "customers" c').map((s) => [s.alias, s.table.id])).toEqual([["Orders", "main.Orders"], ["c", "main.customers"]]);
    expect(complete(lite, "SELECT * FROM orders o JOIN customers c ON ", 43)[0].insert).toBe("o.customer_id = c.id");
  });
  it("offers SQLite's own words", () => {
    const names = new Set(complete(lite, "SELECT ", 7).map((s) => s.label));
    expect(["strftime", "group_concat", "EXPLAIN QUERY PLAN", "ON CONFLICT DO UPDATE", "GLOB"].filter((n) => !names.has(n))).toEqual([]);
    expect(["ILIKE", "date_trunc", "SHOW TABLES"].filter((n) => names.has(n))).toEqual([]);
  });
});
