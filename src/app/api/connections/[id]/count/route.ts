import { authed } from "@/server/http/handler";
import { count } from "@/server/services/data";
import { countRequest } from "@/shared/browse";

export const POST = authed({ body: countRequest, limit: "read" }, ({ user, params, body }) => count(user.id, params.id, body));
