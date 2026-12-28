import "server-only";
import { desc, eq } from "drizzle-orm";
import { db } from "../db/client";
import { auditLog } from "../db/schema";
import { newId } from "./crypto";

export type AuditAction =
  | "account.created" | "account.updated" | "account.password_changed"
  | "session.started" | "session.failed" | "session.ended"
  | "connection.created" | "connection.updated" | "connection.deleted" | "connection.tested"
  | "connection.writes_enabled" | "query.write" | "query.write_blocked" | "data.exported";

/** `detail` must never contain credentials or row data. */
export function audit(entry: { userId: string | null; action: AuditAction; target?: string; detail?: string; ip?: string }) {
  db().insert(auditLog).values({ id: newId(), ...entry, detail: entry.detail?.slice(0, 500) }).run();
}

export function listAudit(userId: string, limit = 100) {
  return db().select().from(auditLog).where(eq(auditLog.userId, userId)).orderBy(desc(auditLog.createdAt)).limit(limit).all();
}
