import { describe, expect, it } from "vitest";
import { parseConnectionUrl } from "@/shared/connection";
import { formatBytes, formatDuration, formatRelative } from "@/shared/format";
import { classify, lineAndColumn, quoteIdent, splitStatements } from "@/shared/sql";

describe("parseConnectionUrl", () => {
  it("reads every part", () => {
    expect(parseConnectionUrl("postgresql://ana:s3cret@db.example.com:6543/shop?sslmode=require")).toMatchObject({
      engine: "postgres", host: "db.example.com", port: 6543, database: "shop", username: "ana", password: "s3cret", sslMode: "require",
    });
  });
  it.each([
    ["postgres://u:p@ss/w#rd@h.io/db", "p@ss/w#rd", "h.io"],
    ["postgres://u:p%40ss@h.io/db", "p@ss", "h.io"],
    ["postgres://u:100%@h.io/db", "100%", "h.io"],
    ["postgres://u:a:b@h.io/db", "a:b", "h.io"],
    ["postgres://u:wh?at@h.io/db", "wh?at", "h.io"],
  ])("handles real-world passwords in %s", (url, password, host) => {
    expect(parseConnectionUrl(url)).toMatchObject({ password, host, database: "db" });
  });
  it("accepts quotes, psql prefixes, IPv6 and missing ports", () => {
    expect(parseConnectionUrl(`psql 'postgres://u@localhost/x'`)).toMatchObject({ host: "localhost", port: 5432, password: "" });
    expect(parseConnectionUrl("postgres://u@[::1]:5433/x")).toMatchObject({ host: "::1", port: 5433 });
  });
  it("identifies engines and providers", () => {
    expect(parseConnectionUrl("mongodb+srv://u:p@c.mongodb.net/x")).toMatchObject({ engine: "mongodb", provider: "MongoDB Atlas" });
    expect(parseConnectionUrl("postgres://u:p@ep-cool.eu.aws.neon.tech/x")?.provider).toBe("Neon");
    expect(parseConnectionUrl("https://example.com")).toBeNull();
    expect(parseConnectionUrl("not a url")).toBeNull();
  });
});

describe("splitStatements", () => {
  it("ignores semicolons in strings, comments and dollar quotes", () => {
    const sql = `SELECT ';' AS a; -- not; here\nSELECT $x$ ; $x$; /* ; /* ; */ */ SELECT "a;b" FROM t;`;
    expect(splitStatements(sql)).toHaveLength(3);
  });
  it("reports positions that point back into the source", () => {
    const sql = "\n  SELECT 1;\n\nSELECT 2 ;";
    for (const s of splitStatements(sql)) expect(sql.slice(s.start, s.end)).toBe(s.text);
  });
  it("knows that a carriage return ends a comment too", () => {
    expect(splitStatements("SELECT 1 --x\r; SELECT 2")).toHaveLength(2);
    expect(classify("EXPLAIN ANALYZE --x\rDELETE FROM t").readOnly).toBe(false);
  });
  it("drops comment-only fragments and survives unterminated quotes", () => {
    expect(splitStatements("-- just a note\n;")).toHaveLength(0);
    expect(splitStatements("SELECT 'oops")).toHaveLength(1);
    expect(splitStatements(String.raw`SELECT E'it\'s; fine'; SELECT 2`)).toHaveLength(2);
  });
});

describe("classify", () => {
  it.each([
    "SELECT 1", "  -- hi\n select * from t", "(select 1) union (select 2)", "WITH a AS (SELECT 1) SELECT * FROM a", "VALUES (1)", "TABLE t",
    "SHOW work_mem", "EXPLAIN ANALYZE SELECT 1", "SELECT 'delete from t'", `SELECT "update" FROM t`, "WITH u AS (SELECT updated_at FROM t) SELECT * FROM u",
  ])("allows %s", (sql) => expect(classify(sql).readOnly).toBe(true));
  it.each([
    "DELETE FROM t", "/* x */ DROP TABLE t", "WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d", "SELECT * INTO new FROM t", "EXPLAIN ANALYZE DELETE FROM t",
    "COPY t TO PROGRAM 'sh'", "DO $$ BEGIN END $$", "SET ROLE admin", "CALL p()", "COMMIT", "BEGIN", "", "VACUUM", "LISTEN x",
  ])("refuses %s", (sql) => expect(classify(sql).readOnly).toBe(false));
  it("flags statements that touch everything", () => {
    expect(classify("DELETE FROM t").destructive).toBe(true);
    expect(classify("DELETE FROM t WHERE id = 1").destructive).toBe(false);
    expect(classify("DELETE FROM t -- WHERE id = 1").destructive).toBe(true);
    expect(classify("ALTER TABLE t DROP COLUMN c").destructive).toBe(true);
  });
});

it("quotes identifiers only when needed", () => {
  expect(quoteIdent("orders")).toBe("orders");
  expect(quoteIdent("Order")).toBe('"Order"');
  expect(quoteIdent("user")).toBe('"user"');
  expect(quoteIdent('a"b')).toBe('"a""b"');
});

it("formats for people", () => {
  expect(lineAndColumn("a\nbcd", 3)).toEqual({ line: 2, column: 2 });
  expect(formatBytes(1536)).toBe("1.5 KB");
  expect(formatDuration(1234)).toBe("1.23 s");
  const now = Date.now();
  expect(formatRelative(new Date(now - 5000).toISOString(), now)).toBe("just now");
  expect(formatRelative(new Date(now - 3 * 3600_000).toISOString(), now)).toBe("3 hrs ago");
  expect(formatRelative(new Date(now - 60_000).toISOString(), now)).toBe("1 min ago");
});
