import { authed } from "@/server/http/handler";
import { audit } from "@/server/security/audit";
import { createConnection, listConnections } from "@/server/services/connections";
import { connectionInput } from "@/shared/connection";

export const GET = authed({ limit: "read" }, async ({ user }) => listConnections(user.id));
export const POST = authed({ body: connectionInput, limit: "connect" }, async ({ user, body, ip }) => {
  const connection = createConnection(user.id, body);
  audit({ userId: user.id, action: "connection.created", target: connection.id, detail: connection.name, ip });
  if (connection.allowWrites) audit({ userId: user.id, action: "connection.writes_enabled", target: connection.id, detail: connection.name, ip });
  return connection;
});
