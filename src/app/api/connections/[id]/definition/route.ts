import { authed } from "@/server/http/handler";
import { getDefinition } from "@/server/services/data";

export const GET = authed({ limit: "read" }, async ({ user, params, request }) => {
  const q = new URL(request.url).searchParams;
  return { sql: await getDefinition(user.id, params.id, q.get("schema") ?? "", q.get("table") ?? "") };
});
