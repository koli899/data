// Runs the sample database (PGlite: real Postgres compiled to WASM) in its own
// thread. The parent terminates this thread when a query exceeds its time limit,
// because WASM can't be interrupted from the outside any other way.
import { mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { PGlite } from "@electric-sql/pglite";

const { dir, sqlDir } = workerData;
const lock = path.join(dir, "..", "sample.lock");

/** Two processes must never open the same data directory. */
function claim() {
  try {
    writeFileSync(lock, String(process.pid), { flag: "wx" });
    return true;
  } catch {
    const owner = Number(readFileSync(/* turbopackIgnore: true */ lock, "utf8"));
    if (owner === process.pid) return true;
    try {
      process.kill(owner, 0);
      return false;
    } catch {
      unlinkSync(lock);
      return claim();
    }
  }
}

/** Pass values through as Postgres text. PGlite otherwise turns them into JS numbers and dates. */
function rawValues(db) {
  const identity = (v) => v;
  for (const oid of Object.keys(db.parsers)) db.parsers[oid] = identity;
  for (const oid of Object.keys(db.serializers)) db.serializers[oid] = identity;
  return db;
}

async function seed(db) {
  for (const file of ["schema.sql", "data.sql"]) await db.exec(readFileSync(path.join(/* turbopackIgnore: true */ sqlDir, file), "utf8"));
}

async function open() {
  mkdirSync(path.dirname(dir), { recursive: true });
  if (!claim()) {
    const db = await PGlite.create();
    await seed(db);
    return db;
  }
  const marker = path.join(dir, "..", "sample.ready");
  let ready = false;
  try { ready = readFileSync(/* turbopackIgnore: true */ marker, "utf8") === "1"; } catch { /* first run */ }
  // Without the marker an earlier seed was interrupted, so start clean.
  if (!ready) rmSync(dir, { recursive: true, force: true });
  const db = await PGlite.create({ dataDir: dir });
  if (!ready) {
    await seed(db);
    await db.exec("CHECKPOINT");
    writeFileSync(marker, "1");
  }
  return db;
}

const ready = open().then(rawValues);
ready.then(() => parentPort.postMessage({ ready: true }), (e) => parentPort.postMessage({ ready: false, message: String(e?.message ?? e) }));

parentPort.on("message", async ({ id, text, params }) => {
  try {
    const db = await ready;
    const r = await db.query(text, params ?? [], { rowMode: "array" });
    parentPort.postMessage({ id, result: { fields: r.fields.map((f) => ({ name: f.name, oid: f.dataTypeID })), rows: r.rows, command: r.command ?? "", rowCount: r.rowCount ?? null } });
  } catch (e) {
    parentPort.postMessage({ id, error: { message: e?.message, code: e?.code, position: e?.position, detail: e?.detail, hint: e?.hint } });
  }
});
