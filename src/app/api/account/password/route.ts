import { eq } from "drizzle-orm";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { endOtherSessions } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { AppError } from "@/server/http/errors";
import { authed } from "@/server/http/handler";
import { audit } from "@/server/security/audit";
import { passwordInput } from "@/shared/account";

export const POST = authed({ body: passwordInput, limit: "auth" }, async ({ user, body, ip }) => {
  const row = db().select().from(users).where(eq(users.id, user.id)).get();
  if (!(await verifyPassword(body.current, row?.passwordHash))) {
    throw new AppError("invalid", "The current password is wrong.", { fields: { current: "This isn't your current password" } });
  }
  db().update(users).set({ passwordHash: await hashPassword(body.next) }).where(eq(users.id, user.id)).run();
  const ended = await endOtherSessions(user.id);
  audit({ userId: user.id, action: "account.password_changed", ip });
  return { endedSessions: ended };
});
