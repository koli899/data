import { authed } from "@/server/http/handler";
import { runQuery } from "@/server/services/queries";
import { queryRequest } from "@/shared/query";

export const POST = authed({ body: queryRequest, limit: "query" }, ({ user, params, body, request, ip }) => runQuery(user.id, params.id, body, request.signal, ip));
