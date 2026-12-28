import { authed } from "@/server/http/handler";
import { getSnapshot } from "@/server/services/metadata";

export const GET = authed({ limit: "read" }, async ({ user, params }) => getSnapshot(user.id, params.id));
export const POST = authed({ limit: "connect" }, async ({ user, params }) => getSnapshot(user.id, params.id, true));
