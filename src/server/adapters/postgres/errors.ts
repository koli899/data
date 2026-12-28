import "server-only";
import { lineAndColumn } from "@/shared/sql";
import { AppError, ConnectionError } from "../../http/errors";

type PgLike = { code?: string; message?: string; position?: string | number; detail?: string; hint?: string };

const TLS_CODES = /^(ERR_TLS|ERR_SSL|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO|CERT_|HOSTNAME_MISMATCH|EPROTO)/;

/** Maps driver errors to a state and advice. The raw message is never passed on. */
export function toConnectionError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const e = (error ?? {}) as PgLike;
  const code = e.code ?? "";
  const message = e.message ?? "";
  if (code === "28P01") return new ConnectionError("auth_failed", "The server rejected this username and password.");
  if (code === "28000") {
    return /no encryption|SSL off/i.test(message)
      ? new ConnectionError("ssl_error", "The server only accepts encrypted connections. Set SSL to Require.")
      : new ConnectionError("auth_failed", "The server doesn't allow this user to connect from here. Check the username and the server's access rules.");
  }
  if (code === "3D000") return new ConnectionError("database_missing", "The server is reachable, but this database doesn't exist on it.");
  if (code === "53300" || /remaining connection slots|too many clients/i.test(message)) {
    return new ConnectionError("overloaded", "The server has no free connection slots. Try again shortly, or connect through a pooler.");
  }
  if (code === "ECONNREFUSED") return new ConnectionError("refused", "Nothing is accepting connections on this host and port. Check the port and that the database is running.");
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return new ConnectionError("host_not_found", "The host name could not be found.");
  if (code === "ETIMEDOUT" || code === "EHOSTUNREACH" || code === "ENETUNREACH" || /timeout/i.test(message)) {
    return new ConnectionError("timeout", "The server didn't answer in time. A firewall or IP allow-list is the usual cause.");
  }
  if (/does not support SSL/i.test(message)) return new ConnectionError("ssl_error", "The server doesn't support SSL. Set SSL to Off or Prefer.");
  if (TLS_CODES.test(code) || /certificate|SSL/i.test(message)) {
    return new ConnectionError("ssl_error", "The server's certificate couldn't be verified. Add its CA certificate, or set SSL to Require to skip verification.");
  }
  if (code === "57P01" || code === "57P03" || code === "ECONNRESET" || code === "EPIPE" || /terminated|Connection ended|not queryable/i.test(message)) {
    return new ConnectionError("lost", "The connection dropped. Reconnect to continue.");
  }
  return new ConnectionError("failed", "The server refused the connection for an unrecognised reason.");
}

const isSqlState = (code: unknown): code is string => typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) && !/^E[A-Z]{4}$/.test(code);

/**
 * Maps a failed statement. `offset` is how many characters we put in front of the
 * user's SQL, so the reported position points at what they typed.
 */
export function toQueryError(error: unknown, sql = "", offset = 0): AppError {
  if (error instanceof AppError) return error;
  const e = (error ?? {}) as PgLike;
  if (!isSqlState(e.code) || e.code.startsWith("08") || e.code === "57P01") return toConnectionError(error);
  if (e.code === "57014") return new AppError("timeout", "The query ran past its time limit and was stopped.");
  if (e.code === "25006") return new AppError("write_blocked", "This statement changes data, and the connection is read-only.");
  const raw = Number(e.position);
  const position = Number.isFinite(raw) && raw > offset && raw - offset <= sql.length + 1 ? raw - offset - 1 : null;
  const at = position === null ? null : lineAndColumn(sql, position);
  const message = (e.message ?? "The query failed.").replace(/^./, (c) => c.toUpperCase());
  return new AppError("query", message, {
    sql: { position, line: at?.line ?? null, column: at?.column ?? null, detail: e.detail ?? null, hint: e.hint ?? null, sqlState: e.code },
  });
}
