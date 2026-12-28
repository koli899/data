import { authed } from "@/server/http/handler";
import { deleteSaved } from "@/server/services/queries";

export const DELETE = authed({ limit: "read" }, async ({ user, params }) => deleteSaved(user.id, params.queryId));
