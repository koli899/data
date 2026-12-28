import "server-only";
import { and, desc, eq, like, lte, type SQL } from "drizzle-orm";
import type { HistoryEntry, QueryResult, QuerySpec, SavedQuery } from "@/shared/query";
import { classify, dialectOf, redactSecrets, splitStatements } from "@/shared/sql";
import type { EngineId } from "@/shared/metadata";
import { db } from "../db/client";
import { queryHistory, savedQueries } from "../db/schema";
import { AppError } from "../http/errors";
import { audit } from "../security/audit";
import { newId } from "../security/crypto";
import { adapterFor, ownedConnection } from "./connections";
import { forgetSnapshot } from "./metadata";

const running: Map<string, AbortController> = ((globalThis as { __quarryRuns?: Map<string, AbortController> }).__quarryRuns ??= new Map());
const HISTORY_KEEP = 2_000;

/** Runs cancelled before they got here. A slow network can deliver the two requests in the wrong order. */
const cancelledEarly: Map<string, number> = ((globalThis as { __quarryCancelled?: Map<string, number> }).__quarryCancelled ??= new Map());
const EARLY_MS = 60_000, EARLY_MAX = 500;

export async function runQuery(userId: string, connectionId: string, spec: QuerySpec, requestSignal: AbortSignal, ip: string): Promise<QueryResult> {
  const row = ownedConnection(userId, connectionId);
  const dialect = dialectOf(row.engine as EngineId);
  const statements = splitStatements(spec.sql, dialect);
  if (statements.length !== 1) throw new AppError("invalid", "Run one statement at a time.");
  const kind = classify(spec.sql, dialect);

  if (spec.mode === "write") {
    if (!row.allowWrites || row.isSample) {
      audit({ userId, action: "query.write_blocked", target: connectionId, detail: kind.verb, ip });
      throw new AppError("write_blocked", "This connection is read-only. Turn on writes in its settings first.");
    }
    if (!spec.confirmed) throw new AppError("write_blocked", "Confirm this statement before running it.");
  }

  const controller = new AbortController();
  const key = `${userId}:${spec.runId}`;
  if (running.has(key)) throw new AppError("conflict", "This query is already running.");
  running.set(key, controller);
  if (cancelledEarly.delete(key)) controller.abort();
  const started = performance.now();
  const record = (entry: Pick<HistoryEntry, "status" | "error" | "rowCount">) => {
    if (spec.source === "chart") return;
    db().insert(queryHistory).values({
      id: newId(), userId, connectionId, connectionName: row.name, sql: redactSecrets(spec.sql), mode: spec.mode, source: spec.source,
      durationMs: Math.round(performance.now() - started), ...entry,
    }).run();
    trimHistory(userId);
  };
  try {
    const adapter = await adapterFor(row);
    const result = await adapter.execute({ ...spec, sql: statements[0].text }, AbortSignal.any([controller.signal, requestSignal]));
    record({ status: "ok", error: null, rowCount: result.affected ?? (kind.readOnly ? result.rows.length : null) });
    if (spec.mode === "write" && !kind.readOnly) {
      audit({ userId, action: "query.write", target: connectionId, detail: kind.verb, ip });
      if (/^(create|alter|drop|comment|truncate|rename)$/.test(kind.verb)) forgetSnapshot(connectionId);
    }
    return result;
  } catch (error) {
    if (error instanceof AppError) record({ status: error.code === "cancelled" ? "cancelled" : "error", error: error.message, rowCount: null });
    throw shiftPosition(error, statements[0].start);
  } finally {
    running.delete(key);
  }
}

/** The statement was trimmed before running; report positions in the text that was sent. */
function shiftPosition(error: unknown, by: number) {
  if (error instanceof AppError && error.extra.sql?.position != null) error.extra.sql.position += by;
  return error;
}

export function cancelQuery(userId: string, runId: string) {
  const key = `${userId}:${runId}`;
  const controller = running.get(key);
  controller?.abort();
  if (!controller) {
    for (const [old, at] of cancelledEarly) if (cancelledEarly.size >= EARLY_MAX || Date.now() - at > EARLY_MS) cancelledEarly.delete(old); else break;
    cancelledEarly.set(key, Date.now());
  }
  return { cancelled: Boolean(controller) };
}

export function listHistory(userId: string, filter: { connectionId?: string; search?: string; status?: string; limit?: number }): HistoryEntry[] {
  const where: (SQL | undefined)[] = [eq(queryHistory.userId, userId)];
  if (filter.connectionId) where.push(eq(queryHistory.connectionId, filter.connectionId));
  if (filter.status) where.push(eq(queryHistory.status, filter.status));
  if (filter.search) where.push(like(queryHistory.sql, `%${filter.search}%`));
  return db().select().from(queryHistory).where(and(...where)).orderBy(desc(queryHistory.createdAt)).limit(Math.min(filter.limit ?? 200, 500)).all()
    .map(({ userId: _, createdAt, ...h }) => ({ ...h, createdAt: createdAt.toISOString() }) as HistoryEntry);
}

export function clearHistory(userId: string, connectionId?: string) {
  const where = connectionId ? and(eq(queryHistory.userId, userId), eq(queryHistory.connectionId, connectionId)) : eq(queryHistory.userId, userId);
  return { deleted: db().delete(queryHistory).where(where).run().changes };
}

/** Keeps the newest entries per user so the table can't grow without bound. */
function trimHistory(userId: string) {
  const edge = db().select({ at: queryHistory.createdAt }).from(queryHistory).where(eq(queryHistory.userId, userId))
    .orderBy(desc(queryHistory.createdAt)).limit(1).offset(HISTORY_KEEP).get();
  if (edge) db().delete(queryHistory).where(and(eq(queryHistory.userId, userId), lte(queryHistory.createdAt, edge.at))).run();
}

const toSaved = ({ userId: _, updatedAt, ...q }: typeof savedQueries.$inferSelect): SavedQuery => ({ ...q, updatedAt: updatedAt.toISOString() });

export const listSaved = (userId: string, connectionId: string) =>
  db().select().from(savedQueries).where(and(eq(savedQueries.userId, userId), eq(savedQueries.connectionId, connectionId))).orderBy(desc(savedQueries.updatedAt)).all().map(toSaved);

export function saveQuery(userId: string, input: { connectionId: string; name: string; sql: string }) {
  ownedConnection(userId, input.connectionId);
  return toSaved(db().insert(savedQueries).values({ id: newId(), userId, ...input, updatedAt: new Date() }).returning().get());
}

export function deleteSaved(userId: string, id: string) {
  const { changes } = db().delete(savedQueries).where(and(eq(savedQueries.id, id), eq(savedQueries.userId, userId))).run();
  if (!changes) throw new AppError("not_found", "This saved query doesn't exist.");
}
