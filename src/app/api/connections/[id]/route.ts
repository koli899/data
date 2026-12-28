import { authed } from "@/server/http/handler";
import { audit } from "@/server/security/audit";
import { deleteConnection, ownedConnection, toDto, updateConnection } from "@/server/services/connections";
import { forgetSnapshot } from "@/server/services/metadata";
import { connectionUpdate } from "@/shared/connection";

export const GET = authed({ limit: "read" }, async ({ user, params }) => toDto(ownedConnection(user.id, params.id)));
export const PATCH = authed({ body: connectionUpdate, limit: "connect" }, async ({ user, params, body, ip }) => {
  const before = ownedConnection(user.id, params.id);
  const connection = await updateConnection(user.id, params.id, body);
  forgetSnapshot(params.id);
  audit({ userId: user.id, action: "connection.updated", target: connection.id, detail: connection.name, ip });
  if (connection.allowWrites && !before.allowWrites) audit({ userId: user.id, action: "connection.writes_enabled", target: connection.id, detail: connection.name, ip });
  return connection;
});
export const DELETE = authed({ limit: "connect" }, async ({ user, params, ip }) => {
  const row = await deleteConnection(user.id, params.id);
  forgetSnapshot(params.id);
  audit({ userId: user.id, action: "connection.deleted", target: row.id, detail: row.name, ip });
});
