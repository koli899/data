import { authed } from "@/server/http/handler";
import { checkConnection } from "@/server/services/connections";

export const GET = authed({ limit: "read" }, async ({ user, params }) => checkConnection(user.id, params.id));
/** Reconnect: drops the pool and dials again. */
export const POST = authed({ limit: "connect" }, async ({ user, params }) => checkConnection(user.id, params.id, true));
