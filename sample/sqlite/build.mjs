// Makes the Tidewater sample as a SQLite file: `pnpm sample:sqlite`. The tests use it too.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const here = path.dirname(fileURLToPath(import.meta.url));
/** QUARRY_... are the names these settings had at first. */
const setting = (name) => process.env[`USEQUERY_${name}`] || process.env[`QUARRY_${name}`];

export function buildSample(file) {
  if (existsSync(file)) throw new Error(`${file} is already there.`);
  mkdirSync(path.dirname(file), { recursive: true });
  // Under another name until it's complete, so nobody opens half a database.
  const draft = `${file}.new`;
  rmSync(draft, { force: true });
  const db = new Database(draft);
  let state = 42;
  // mulberry32, a small random generator that can start from a seed.
  const rand = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const now = Date.now();
  db.function("rand", rand);
  db.function("elt", { varargs: true, deterministic: true }, (n, ...list) => list[Math.floor(n) - 1] ?? null);
  db.function("ago", (days) => new Date(now - days * 86_400_000).toISOString().slice(0, 19).replace("T", " "));
  db.function("hash", { deterministic: true }, (value) => createHash("sha256").update(String(value)).digest("hex"));
  db.pragma("synchronous = OFF");
  db.pragma("foreign_keys = OFF");
  for (const part of ["schema.sql", "data.sql"]) db.exec(`BEGIN;\n${readFileSync(path.join(here, part), "utf8")}\nCOMMIT;`);
  const broken = db.pragma("foreign_key_check");
  db.close();
  if (broken.length) throw new Error(`${broken.length} rows point to nothing.`);
  renameSync(draft, file);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = path.resolve(setting("SQLITE_DIR") || path.join(setting("DATA_DIR") || ".data", "sqlite"));
  const file = path.join(folder, "tidewater.db");
  try {
    buildSample(file);
    console.log(`Made ${file}. Add a SQLite connection and choose tidewater.db.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
