import { authed } from "@/server/http/handler";
import { clearHistory, listHistory } from "@/server/services/queries";

export const GET = authed({ limit: "read" }, async ({ user, request }) => {
  const q = new URL(request.url).searchParams;
  return listHistory(user.id, {
    connectionId: q.get("connection") || undefined, search: q.get("search")?.slice(0, 200) || undefined,
    status: q.get("status") || undefined, limit: Number(q.get("limit")) || undefined,
  });
});
export const DELETE = authed({ limit: "read" }, async ({ user, request }) =>
  clearHistory(user.id, new URL(request.url).searchParams.get("connection") || undefined));
