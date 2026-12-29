import "server-only";
import { and, asc, eq } from "drizzle-orm";
import type { z } from "zod";
import { isFile, missingFields, NO_SERVER, type ConnectionDto, type ConnectionInput, type ConnectionReport, type connectionTest, type connectionUpdate, type SslMode } from "@/shared/connection";
import { engineInfo, WORKING_ENGINES } from "@/shared/engines";
import type { EngineId } from "@/shared/metadata";
import { PostgresAdapter } from "../adapters/postgres";
import { adapterFactory } from "../adapters/registry";
import type { ConnectionSecrets, DatabaseAdapter } from "../adapters/types";
import { db } from "../db/client";
import { connections } from "../db/schema";
import { AppError, ConnectionError } from "../http/errors";
import { SampleExecutor } from "../sample/executor";
import { newId, open, seal } from "../security/crypto";

type Row = typeof connections.$inferSelect;
type Live = { adapter: Promise<DatabaseAdapter>; openedAt: number; usedAt: number };

type Store = { live: Map<string, Live>; sample?: DatabaseAdapter };
const store: Store = ((globalThis as { __quarryLive?: Store }).__quarryLive ??= { live: new Map() });

const IDLE_MS = 5 * 60_000;
/** Reopen pools now and then so a changed DNS record is picked up and checked again. */
const MAX_AGE_MS = 30 * 60_000;
const MAX_LIVE = 60;
const MAX_PER_USER = 50;

export const toDto = (row: Row): ConnectionDto => ({
  id: row.id, name: row.name, engine: row.engine as EngineId, host: row.host, port: row.port, database: row.database,
  username: row.username, authSource: row.authSource ?? "", sslMode: row.sslMode as SslMode, hasCa: row.hasCa, color: row.color,
  allowWrites: row.allowWrites && !row.isSample, isSample: row.isSample,
  createdAt: row.createdAt.toISOString(), lastConnectedAt: row.lastConnectedAt?.toISOString() ?? null,
});

export const listConnections = (userId: string): ConnectionDto[] =>
  db().select().from(connections).where(eq(connections.userId, userId)).orderBy(asc(connections.createdAt)).all().map(toDto);

/** The only way to read a connection. Someone else's id behaves like a missing one. */
export function ownedConnection(userId: string, id: string): Row {
  const row = db().select().from(connections).where(and(eq(connections.id, id), eq(connections.userId, userId))).get();
  if (!row) throw new AppError("not_found", "This connection doesn't exist or was deleted.");
  return row;
}

const sealSecret = (id: string, password: string, sslCa: string | undefined) => seal(JSON.stringify({ password, sslCa: sslCa?.trim() || null }), id);

function secretsOf(row: Row): ConnectionSecrets {
  let secret: { password: string; sslCa: string | null };
  try {
    secret = JSON.parse(open(row.secret, row.id));
  } catch {
    throw new ConnectionError("auth_failed", "The stored password can't be decrypted. The server's encryption key has changed. Enter the password again.");
  }
  return { host: row.host, port: row.port, database: row.database, username: row.username, authSource: row.authSource ?? "", sslMode: row.sslMode as SslMode, ...secret };
}

function assertSupported(engine: EngineId) {
  const factory = adapterFactory(engine);
  if (!factory) throw new ConnectionError("unsupported", `${engineInfo(engine).label} isn't supported yet. Quarry works with ${WORKING_ENGINES}.`);
  return factory;
}

/** MongoDB can be tested without a database, to see which there are. It can't be opened without one. */
const assertDatabase = (engine: EngineId, database: string) => {
  if (!database) throw new AppError("invalid", "Enter a database name.", { fields: { database: engine === "mongodb" ? "Enter a database name, or test the connection to see which there are" : "Enter a database name" } });
};

export function createConnection(userId: string, input: ConnectionInput): ConnectionDto {
  assertSupported(input.engine);
  assertDatabase(input.engine, input.database);
  if (listConnections(userId).length >= MAX_PER_USER) throw new AppError("conflict", `You can save up to ${MAX_PER_USER} connections.`);
  const id = newId();
  const { password, sslCa, ...rest } = isFile(input.engine) ? { ...input, ...NO_SERVER, password: "", sslCa: undefined } : input;
  return toDto(db().insert(connections).values({ id, userId, ...rest, hasCa: Boolean(sslCa?.trim()), secret: sealSecret(id, password, sslCa) }).returning().get());
}

export function createSampleConnection(userId: string): ConnectionDto {
  const existing = listConnections(userId).find((c) => c.isSample);
  if (existing) return existing;
  const id = newId();
  return toDto(db().insert(connections).values({
    id, userId, name: "Tidewater Coffee", engine: "postgres", host: "sample", port: 0, database: "tidewater", username: "sample",
    sslMode: "disable", color: 2, isSample: true, secret: sealSecret(id, "", undefined),
  }).returning().get());
}

/** Same server and credentials, different database. */
export async function cloneForDatabase(userId: string, id: string, database: string): Promise<ConnectionDto> {
  const row = ownedConnection(userId, id);
  if (row.isSample) throw new AppError("invalid", "The sample has only one database.");
  const twin = listConnections(userId).find((c) => c.host === row.host && c.port === row.port && c.username === row.username && c.engine === row.engine && c.database === database);
  if (twin) return twin;
  const secrets = secretsOf(row);
  return createConnection(userId, {
    name: database.slice(0, 60), engine: row.engine as EngineId, host: row.host, port: row.port, database, username: row.username,
    // Without a name, the user is looked for in the database being opened. That isn't the new one.
    authSource: row.authSource || (row.engine === "mongodb" && row.username ? ((await checkConnection(userId, id)).authSource ?? "") : ""), password: secrets.password, sslMode: secrets.sslMode, sslCa: secrets.sslCa ?? undefined, color: row.color, allowWrites: false,
  });
}

export async function updateConnection(userId: string, id: string, input: z.output<typeof connectionUpdate>): Promise<ConnectionDto> {
  const row = ownedConnection(userId, id);
  if (row.isSample) {
    return toDto(db().update(connections).set({ name: input.name ?? row.name, color: input.color ?? row.color }).where(eq(connections.id, id)).returning().get()!);
  }
  const engine = input.engine ?? (row.engine as EngineId), file = isFile(engine);
  assertSupported(engine);
  // An update can leave fields out, so only the result shows whether something is missing.
  const missing = missingFields({ ...row, ...input, engine });
  if (Object.keys(missing).length) throw new AppError("invalid", "Some fields are missing.", { fields: missing });
  assertDatabase(engine, input.database ?? row.database);
  const { password, sslCa, ...rest } = file ? { ...input, ...NO_SERVER, password: "", sslCa: "" } : input;
  // Sending a stored password to a new address would hand it to whoever runs that address.
  const moved = !file && ((input.host !== undefined && input.host !== row.host) || (input.port !== undefined && input.port !== row.port));
  // MongoDB can run without users, and then there never was a password.
  const nobody = engine === "mongodb" && !(input.username ?? row.username) && !secretsOf(row).password;
  if (moved && password === undefined && !nobody) throw new AppError("invalid", "Enter the password again to use it with a different host or port.", { fields: { password: "Required when the host or port changes" } });
  let secret = row.secret;
  let hasCa = row.hasCa;
  if (password !== undefined || sslCa !== undefined) {
    const current = password === undefined || sslCa === undefined ? secretsOf(row) : null;
    const ca = sslCa ?? current?.sslCa ?? undefined;
    secret = sealSecret(id, password ?? current!.password, ca);
    hasCa = Boolean(ca?.trim());
  }
  const updated = db().update(connections).set({ ...rest, secret, hasCa }).where(eq(connections.id, id)).returning().get()!;
  await disconnect(id);
  return toDto(updated);
}

export async function deleteConnection(userId: string, id: string) {
  const row = ownedConnection(userId, id);
  await disconnect(id);
  db().delete(connections).where(eq(connections.id, id)).run();
  return row;
}

const sampleAdapter = () => (store.sample ??= new PostgresAdapter(new SampleExecutor()));

function sweep(now: number) {
  for (const [id, live] of store.live) if (now - live.usedAt > IDLE_MS || now - live.openedAt > MAX_AGE_MS) void disconnect(id);
  if (store.live.size <= MAX_LIVE) return;
  const oldest = [...store.live.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt).slice(0, store.live.size - MAX_LIVE);
  for (const [id] of oldest) void disconnect(id);
}

export async function adapterFor(row: Row): Promise<DatabaseAdapter> {
  if (row.isSample) return sampleAdapter();
  const now = Date.now();
  sweep(now);
  const hit = store.live.get(row.id);
  if (hit) {
    hit.usedAt = now;
    return hit.adapter;
  }
  const adapter = assertSupported(row.engine as EngineId)(secretsOf(row));
  store.live.set(row.id, { adapter, openedAt: now, usedAt: now });
  adapter.catch(() => store.live.delete(row.id));
  return adapter;
}

export async function disconnect(id: string) {
  const live = store.live.get(id);
  store.live.delete(id);
  await live?.adapter.then((a) => a.close()).catch(() => {});
}

const asReport = (error: unknown): ConnectionReport => {
  if (!(error instanceof ConnectionError)) throw error;
  return { state: error.state, message: error.message, latencyMs: null, version: null, encrypted: null, canWrite: null };
};

/** Health of a saved connection. `fresh` drops the pool first, for "reconnect". */
export async function checkConnection(userId: string, id: string, fresh = false): Promise<ConnectionReport> {
  const row = ownedConnection(userId, id);
  if (fresh) await disconnect(id);
  let report: ConnectionReport;
  try {
    report = await (await adapterFor(row)).probe();
  } catch (error) {
    report = asReport(error);
  }
  if (report.state === "connected") {
    db().update(connections).set({ lastConnectedAt: new Date() }).where(eq(connections.id, id)).run();
  } else {
    await disconnect(id);
    // It worked before and now nothing answers: that's a lost connection, not a wrong setting.
    if (!fresh && row.lastConnectedAt && (report.state === "refused" || report.state === "timeout")) {
      report = { ...report, state: "lost", message: `This connection worked before, but the server stopped answering. ${report.message}` };
    }
  }
  return report;
}

/** Tries settings that aren't saved yet, over a connection that is closed again. */
export async function testSettings(userId: string, input: z.output<typeof connectionTest>): Promise<ConnectionReport> {
  let password = input.password;
  let sslCa: string | null = input.sslCa?.trim() || null;
  // A file has no password to look up.
  if (input.connectionId && !isFile(input.engine)) {
    const row = ownedConnection(userId, input.connectionId);
    if (row.isSample) return checkConnection(userId, row.id);
    const stored = secretsOf(row);
    if (password === undefined) {
      if (row.host !== input.host || row.port !== input.port) {
        throw new AppError("invalid", "Enter the password again to test a different host or port.", { fields: { password: "Required when the host or port changes" } });
      }
      password = stored.password;
    }
    if (input.sslCa === undefined) sslCa = stored.sslCa;
  }
  let adapter: DatabaseAdapter | undefined;
  try {
    adapter = await assertSupported(input.engine)({
      host: input.host, port: input.port, database: input.database, username: input.username, authSource: input.authSource, password: password ?? "", sslMode: input.sslMode, sslCa,
    });
    return await adapter.probe();
  } catch (error) {
    return asReport(error);
  } finally {
    await adapter?.close();
  }
}
