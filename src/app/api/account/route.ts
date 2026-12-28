import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { authed } from "@/server/http/handler";
import { audit } from "@/server/security/audit";
import { profileInput } from "@/shared/account";

export const PATCH = authed({ body: profileInput, limit: "read" }, async ({ user, body, ip }) => {
  db().update(users).set({ name: body.name }).where(eq(users.id, user.id)).run();
  audit({ userId: user.id, action: "account.updated", ip });
});
