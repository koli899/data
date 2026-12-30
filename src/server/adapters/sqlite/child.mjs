// Runs SQLite in a process of its own. A query can't be interrupted from outside, so the parent ends this
// process when one runs too long or is cancelled. It also keeps a damaged file from taking the app down.
// One message in, one answer out, one database at a time.
import Database from "better-sqlite3";

let db = null;
let mode = "read";
let rows = null;

const refuse = (message) => Object.assign(new Error(message), { code: "STATEMENT_REFUSED" });

/**
 * SQLite's own opinion of a statement, whatever its text looks like. Opening a file read-only protects that file,
 * but ATTACH would still open any other one, and VACUUM INTO would still write one.
 */
function check(statement, sql) {
  if (statement.reader && (statement.readonly || mode === "write")) return statement;
  if (mode === "read") throw refuse("write");
  // No rows and no changes: ATTACH, DETACH, BEGIN, COMMIT and settings that would be gone again in a moment.
  if (statement.readonly) throw refuse("no_effect");
  for (const [, opcode, , into] of db.prepare(`EXPLAIN ${sql}`).raw().iterate()) if (opcode === "Vacuum" && into) throw refuse("vacuum_into");
  return statement;
}

/** 12.0 stays 12.0, so it's still plain that the column holds a fraction. */
const realText = (n) => (Number.isFinite(n) ? (Number.isInteger(n) && Math.abs(n) < 1e21 ? `${n}.0` : String(n)) : n > 0 ? "Inf" : n < 0 ? "-Inf" : "NaN");

function toText(value, limit) {
  if (value === null) return null;
  if (typeof value === "string") return value.length > limit ? value.slice(0, limit) : value;
  if (typeof value === "bigint") return String(value);
  if (typeof value === "number") return realText(value);
  return `0x${value.subarray(0, Math.ceil(limit / 2)).toString("hex")}`;
}

const read = (statement, params) => statement.raw().safeIntegers().iterate(...(params ?? []));
const NO_LIMIT = Number.MAX_SAFE_INTEGER;

const actions = {
  open(message) {
    db?.close();
    mode = message.mode;
    db = new Database(message.file, { readonly: mode === "read", fileMustExist: true, timeout: message.wait });
    // The file may come from anywhere, so don't let its views and triggers call anything with side effects.
    db.pragma("trusted_schema = OFF");
    db.pragma("cell_size_check = ON");
    // Every read of one session sees the same moment.
    if (mode === "read") db.exec("BEGIN");
  },
  /** The app's own reading. */
  query({ sql, params }) {
    return { rows: Array.from(read(check(db.prepare(sql), sql), params), (row) => row.map((v) => toText(v, NO_LIMIT))) };
  },
  /** Many small questions at once. One that can't be answered, such as a view of a table that's gone, doesn't spoil the rest. */
  batch({ sqls }) {
    return sqls.map((sql) => {
      try {
        return actions.query({ sql }).rows;
      } catch {
        return null;
      }
    });
  },
  /** One statement that a person wrote. */
  run({ sql, limit, cell }) {
    const statement = check(db.prepare(sql), sql);
    if (!statement.reader) return { columns: [], rows: [], affected: statement.run().changes };
    const columns = statement.columns().map((c) => ({ name: c.name, type: c.type, kinds: [] }));
    const out = [];
    for (const row of read(statement)) {
      out.push(row.map((value, i) => {
        const kind = value === null ? null : typeof value === "bigint" ? "integer" : typeof value === "number" ? "real" : typeof value === "string" ? "text" : "blob";
        if (kind && !columns[i].kinds.includes(kind)) columns[i].kinds.push(kind);
        return toText(value, cell);
      }));
      if (out.length >= limit) break;
    }
    return { columns, rows: out, affected: statement.readonly ? null : db.prepare("SELECT changes()").pluck().get() };
  },
  /** Rows in portions, so that a slow reader doesn't fill the memory. */
  start({ sql, params }) {
    rows = read(check(db.prepare(sql), sql), params);
    return actions.next({});
  },
  next({ size = 1000 }) {
    const out = [];
    while (out.length < size) {
      const { value, done } = rows.next();
      if (done) return { rows: out, done: true };
      out.push(value.map((v) => toText(v, NO_LIMIT)));
    }
    return { rows: out, done: false };
  },
  close() {
    rows?.return?.();
    rows = null;
    db?.close();
    db = null;
  },
};

process.on("message", (message) => {
  try {
    process.send({ ok: actions[message.action](message) ?? {} });
  } catch (error) {
    process.send({ error: { code: error?.code ?? null, message: String(error?.message ?? error) } });
  }
});
// The server is gone, so nobody is waiting any more.
process.on("disconnect", () => process.exit(0));
