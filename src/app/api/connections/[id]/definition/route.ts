import { authed } from "@/server/http/handler";
import { getViewDefinition } from "@/server/services/data";

export const GET = authed({ limit: "read" }, async ({ user, params, request }) => {
  const q = new URL(request.url).searchParams;
  return { sql: await getViewDefinition(user.id, params.id, q.get("schema") ?? "", q.get("table") ?? "") };
});
