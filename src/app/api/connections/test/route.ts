import { authed } from "@/server/http/handler";
import { audit } from "@/server/security/audit";
import { testSettings } from "@/server/services/connections";
import { connectionTest, isFile } from "@/shared/connection";

export const POST = authed({ body: connectionTest, limit: "connect" }, async ({ user, body, ip }) => {
  const report = await testSettings(user.id, body);
  audit({ userId: user.id, action: "connection.tested", target: isFile(body.engine) ? body.database : `${body.host}:${body.port}`, detail: report.state, ip });
  return report;
});
