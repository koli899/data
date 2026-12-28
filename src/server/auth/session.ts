import "server-only";
import { and, eq, gt, lt, ne } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { db } from "../db/client";
import { sessions, users } from "../db/schema";
import { env } from "../env";
import { newToken, sha256 } from "../security/crypto";

const COOKIE = "quarry_session";
const LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export type SessionUser = { id: string; email: string; name: string };

export async function startSession(userId: string) {
  const token = newToken();
  const expiresAt = new Date(Date.now() + LIFETIME_MS);
  const userAgent = (await headers()).get("user-agent")?.slice(0, 300) ?? null;
  db().delete(sessions).where(lt(sessions.expiresAt, new Date())).run();
  db().insert(sessions).values({ id: sha256(token), userId, userAgent, expiresAt }).run();
  (await cookies()).set(COOKIE, token, { httpOnly: true, secure: env.secureCookies, sameSite: "lax", path: "/", expires: expiresAt });
}

/** Deduplicated per request. This is the authorization source of truth. */
export const currentUser = cache(async (): Promise<SessionUser | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  return (
    db()
      .select({ id: users.id, email: users.email, name: users.name })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.id, sha256(token)), gt(sessions.expiresAt, new Date())))
      .get() ?? null
  );
});

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) db().delete(sessions).where(eq(sessions.id, sha256(token))).run();
  jar.delete(COOKIE);
}

export async function endOtherSessions(userId: string) {
  const token = (await cookies()).get(COOKIE)?.value ?? "";
  return db().delete(sessions).where(and(eq(sessions.userId, userId), ne(sessions.id, sha256(token)))).run().changes;
}

export async function listSessions(userId: string) {
  const current = sha256((await cookies()).get(COOKIE)?.value ?? "");
  return db()
    .select()
    .from(sessions)
    .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, new Date())))
    .all()
    .map((s) => ({ current: s.id === current, userAgent: s.userAgent, createdAt: s.createdAt.toISOString() }));
}
