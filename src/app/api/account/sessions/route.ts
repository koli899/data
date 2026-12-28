import { endOtherSessions, listSessions } from "@/server/auth/session";
import { authed } from "@/server/http/handler";

export const GET = authed({ limit: "read" }, ({ user }) => listSessions(user.id));
export const DELETE = authed({ limit: "read" }, async ({ user }) => ({ ended: await endOtherSessions(user.id) }));
