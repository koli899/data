import { eq } from "drizzle-orm";
import { verifyPassword } from "@/server/auth/password";
import { startSession } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { AppError } from "@/server/http/errors";
import { open } from "@/server/http/handler";
import { audit } from "@/server/security/audit";
import { rateLimit } from "@/server/security/rate-limit";
import { signInInput } from "@/shared/account";

export const POST = open({ body: signInInput, limit: "auth" }, async ({ body, ip }) => {
  rateLimit("auth", `email:${body.email}`);
  const user = db().select().from(users).where(eq(users.email, body.email)).get();
  if (!(await verifyPassword(body.password, user?.passwordHash)) || !user) {
    audit({ userId: user?.id ?? null, action: "session.failed", ip });
    throw new AppError("unauthorized", "That email and password don't match an account.");
  }
  await startSession(user.id);
  audit({ userId: user.id, action: "session.started", ip });
});
