import { authed } from "@/server/http/handler";
import { listAudit } from "@/server/security/audit";
import type { ActivityEntry } from "@/shared/account";

export const GET = authed({ limit: "read" }, async ({ user }) =>
  listAudit(user.id).map((e): ActivityEntry => ({ id: e.id, action: e.action, target: e.target, detail: e.detail, ip: e.ip, createdAt: e.createdAt.toISOString() })));
