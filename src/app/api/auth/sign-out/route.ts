import { endSession } from "@/server/auth/session";
import { authed } from "@/server/http/handler";
import { audit } from "@/server/security/audit";

export const POST = authed({}, async ({ user, ip }) => {
  await endSession();
  audit({ userId: user.id, action: "session.ended", ip });
});
