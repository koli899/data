import { AppError } from "@/server/http/errors";
import { authed } from "@/server/http/handler";
import { listSaved, saveQuery } from "@/server/services/queries";
import { savedQueryInput } from "@/shared/query";

export const GET = authed({ limit: "read" }, async ({ user, request }) => {
  const connection = new URL(request.url).searchParams.get("connection");
  if (!connection) throw new AppError("invalid", "Choose a connection.");
  return listSaved(user.id, connection);
});
export const POST = authed({ body: savedQueryInput, limit: "read" }, async ({ user, body }) => saveQuery(user.id, body));
