import { z } from "zod";
import { authed } from "@/server/http/handler";
import { cloneForDatabase } from "@/server/services/connections";

/** Opens a sibling database on the same server. The password never leaves the server. */
export const POST = authed({ body: z.object({ database: z.string().min(1).max(128) }), limit: "connect" }, async ({ user, params, body }) =>
  cloneForDatabase(user.id, params.id, body.database));
