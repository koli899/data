import { z } from "zod";
import { authed } from "@/server/http/handler";
import { cancelQuery } from "@/server/services/queries";

export const POST = authed({ body: z.object({ runId: z.string().uuid() }), limit: "read" }, async ({ user, body }) => cancelQuery(user.id, body.runId));
