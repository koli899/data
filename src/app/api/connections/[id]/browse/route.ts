import { authed } from "@/server/http/handler";
import { browse } from "@/server/services/data";
import { browseRequest } from "@/shared/browse";

export const POST = authed({ body: browseRequest, limit: "read" }, ({ user, params, body }) => browse(user.id, params.id, body));
