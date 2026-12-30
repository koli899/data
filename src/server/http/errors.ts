import "server-only";
import { ZodError } from "zod";
import type { ConnectionState } from "@/shared/connection";
import type { ApiErrorBody, ErrorCode } from "@/shared/errors";
import type { EngineId } from "@/shared/metadata";

const STATUS: Record<ErrorCode, number> = {
  unauthorized: 401, forbidden: 403, not_found: 404, invalid: 400, rate_limited: 429, conflict: 409,
  connection: 502, query: 422, timeout: 504, cancelled: 499, write_blocked: 403, internal: 500,
};

/** An error whose message is safe and useful to show to the user. */
export class AppError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly extra: Partial<ApiErrorBody["error"]> = {}) {
    super(message);
  }
}

export class ConnectionError extends AppError {
  /** `actual` names the engine that answered when it isn't the one that was asked for. */
  constructor(readonly state: ConnectionState, message: string, readonly actual?: EngineId) {
    super("connection", message, { state });
  }
}

export function errorResponse(error: unknown): Response {
  if (error instanceof AppError) {
    return Response.json({ error: { code: error.code, message: error.message, ...error.extra } } satisfies ApiErrorBody, { status: STATUS[error.code] });
  }
  if (error instanceof ZodError) {
    const fields: Record<string, string> = {};
    for (const issue of error.issues) fields[issue.path.join(".") || "_"] ??= issue.message;
    return Response.json({ error: { code: "invalid", message: Object.values(fields)[0] ?? "Check the highlighted fields.", fields } } satisfies ApiErrorBody, { status: 400 });
  }
  // Unknown errors may carry hosts, SQL or credentials, so only the type is logged.
  const reference = crypto.randomUUID().slice(0, 8);
  const e = error as { name?: string; code?: string; stack?: string };
  console.error(`[usequery] unexpected error ${reference}: ${e?.name ?? "Error"}${e?.code ? ` (${e.code})` : ""}\n${(e?.stack ?? "").split("\n").filter((l) => l.trim().startsWith("at ")).slice(0, 6).join("\n")}`);
  return Response.json({ error: { code: "internal", message: `Something went wrong on our side. Reference: ${reference}` } } satisfies ApiErrorBody, { status: 500 });
}
