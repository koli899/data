import { authed } from "@/server/http/handler";
import { getRow } from "@/server/services/data";
import { rowRequest } from "@/shared/browse";

export const POST = authed({ body: rowRequest, limit: "read" }, ({ user, params, body }) => getRow(user.id, params.id, body));
