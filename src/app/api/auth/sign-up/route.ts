import { eq } from "drizzle-orm";
import { hashPassword } from "@/server/auth/password";
import { startSession } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { env } from "@/server/env";
import { AppError } from "@/server/http/errors";
import { open } from "@/server/http/handler";
import { audit } from "@/server/security/audit";
import { newId } from "@/server/security/crypto";
import { signUpInput } from "@/shared/account";

export const POST = open({ body: signUpInput, limit: "auth" }, async ({ body, ip }) => {
  if (!env.allowSignups) throw new AppError("forbidden", "New accounts are turned off on this server.");
  const passwordHash = await hashPassword(body.password);
  if (db().select({ id: users.id }).from(users).where(eq(users.email, body.email)).get()) {
    throw new AppError("conflict", "An account with this email already exists. Sign in instead.", { fields: { email: "Already in use" } });
  }
  const id = newId();
  db().insert(users).values({ id, email: body.email, name: body.name, passwordHash }).run();
  await startSession(id);
  audit({ userId: id, action: "account.created", ip });
});
