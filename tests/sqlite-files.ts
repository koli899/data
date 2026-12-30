import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import type { DatabaseAdapter } from "@/server/adapters/types";
import { queryRequest } from "@/shared/query";

export const never = new AbortController().signal;
export const ask = (sql: string, extra = {}) => queryRequest.parse({ runId: crypto.randomUUID(), sql, ...extra });

/** A server of its own for one test file: a data folder, and the folder for SQLite files. Call it before importing anything from the server. */
export function testServer() {
  const root = mkdtempSync(path.join(tmpdir(), "query-sqlite-"));
  const data = path.join(root, "data"), folder = path.join(root, "files");
  mkdirSync(data);
  mkdirSync(folder);
  process.env.USEQUERY_DATA_DIR = data;
  process.env.USEQUERY_SQLITE_DIR = folder;
  return {
    root, data, folder,
    /** Makes a database from a script and returns its name. */
    make(name: string, script = "", setup?: (db: Database.Database) => void) {
      mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
      const db = new Database(path.join(folder, name));
      if (script) db.exec(script);
      setup?.(db);
      db.close();
      return name;
    },
    async open(database: string): Promise<DatabaseAdapter> {
      const { createSqliteAdapter } = await import("@/server/adapters/sqlite");
      return createSqliteAdapter({ host: "", port: 0, database, username: "", password: "", sslMode: "disable", sslCa: null });
    },
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}
