import "server-only";
import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { env } from "../env";
import * as schema from "./schema";

type Db = BetterSQLite3Database<typeof schema>;
const store = globalThis as { __quarryDb?: Db };

/** Quarry's own database: accounts, encrypted connections, history and audit. */
export function db(): Db {
  if (store.__quarryDb) return store.__quarryDb;
  mkdirSync(env.dataDir, { recursive: true, mode: 0o700 });
  const file = path.join(env.dataDir, "quarry.db");
  // Owner only, whatever the folder allows. SQLite gives its -wal and -shm files the same mode.
  closeSync(openSync(file, "a", 0o600));
  chmodSync(file, 0o600);
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  const instance = drizzle(sqlite, { schema });
  migrate(instance, { migrationsFolder: path.join(/* turbopackIgnore: true */ process.cwd(), "drizzle") });
  return (store.__quarryDb = instance);
}
