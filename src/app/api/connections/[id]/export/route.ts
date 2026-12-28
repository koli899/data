import { AppError } from "@/server/http/errors";
import { authed } from "@/server/http/handler";
import { exportTable } from "@/server/services/data";
import { exportRequest } from "@/shared/browse";

/** GET so the browser downloads to disk instead of holding the file in memory. */
export const GET = authed({ limit: "export" }, async ({ user, params, request, ip }) => {
  let spec: unknown;
  try {
    spec = JSON.parse(new URL(request.url).searchParams.get("spec") ?? "");
  } catch {
    throw new AppError("invalid", "The export settings are not valid.");
  }
  return exportTable(user.id, params.id, exportRequest.parse(spec), request.signal, ip);
});
