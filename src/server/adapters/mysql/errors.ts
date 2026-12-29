import "server-only";
import { lineAndColumn } from "@/shared/sql";
import { AppError, ConnectionError } from "../../http/errors";

type MysqlLike = { code?: string; errno?: number; sqlState?: string; message?: string; fatal?: boolean };

const TLS_CODES = /^(HANDSHAKE_SSL_ERROR|ERR_TLS|ERR_SSL|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO|CERT_|HOSTNAME_MISMATCH|EPROTO)/;

/** Maps driver and server errors to a state and advice. The raw message is never passed on: it names the user and address. */
export function toConnectionError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const { code = "", errno = 0, message = "" } = (error ?? {}) as MysqlLike;
  switch (errno) {
    case 1045: case 1698: return new ConnectionError("auth_failed", "The server rejected this username and password.");
    case 1044: return new ConnectionError("auth_failed", "This user isn't allowed to open this database, or it doesn't exist. Check the database name and the user's grants.");
    case 1049: return new ConnectionError("database_missing", "The server is reachable, but this database doesn't exist on it.");
    case 1040: case 1203: case 1226: return new ConnectionError("overloaded", "The server has no free connections. Try again shortly.");
    case 1129: return new ConnectionError("auth_failed", "The server has blocked this address after too many failed attempts. An administrator can clear it with FLUSH HOSTS.");
    case 1130: return new ConnectionError("auth_failed", "The server doesn't accept connections from this address. Check which hosts the user may connect from.");
    case 1820: case 1862: return new ConnectionError("auth_failed", "This user's password has expired. Set a new one on the server first.");
    case 3118: case 4151: return new ConnectionError("auth_failed", "This account is locked on the server.");
    case 3159: return new ConnectionError("ssl_error", "The server only accepts encrypted connections. Set SSL to Require.");
    case 1053: case 1927: return new ConnectionError("lost", "The connection dropped. Reconnect to continue.");
  }
  if (code === "ECONNREFUSED") return new ConnectionError("refused", "Nothing is accepting connections on this host and port. Check the port and that the database is running.");
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return new ConnectionError("host_not_found", "The host name could not be found.");
  if (code === "ETIMEDOUT" || code === "EHOSTUNREACH" || code === "ENETUNREACH") {
    return new ConnectionError("timeout", "The server didn't answer in time. A firewall or IP allow-list is the usual cause.");
  }
  if (code === "HANDSHAKE_NO_SSL_SUPPORT") return new ConnectionError("ssl_error", "The server doesn't support SSL. Set SSL to Off or Prefer.");
  if (code === "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED") {
    return new ConnectionError("ssl_error", "The server wants the password over an encrypted connection. Set SSL to Require, and turn on TLS on the server if it's off.");
  }
  if (code === "AUTH_SWITCH_PLUGIN_ERROR") return new ConnectionError("auth_failed", "This user signs in with a method Quarry doesn't support. Use a user with a normal password.");
  if (TLS_CODES.test(code) || /certificate/i.test(message)) {
    return new ConnectionError("ssl_error", "The server's certificate couldn't be verified. Add its CA certificate, or set SSL to Require to skip verification.");
  }
  if (code === "PROTOCOL_CONNECTION_LOST" || code === "ECONNRESET" || code === "EPIPE" || /closed state|Connection lost/i.test(message)) {
    return new ConnectionError("lost", "The connection dropped. Reconnect to continue.");
  }
  return new ConnectionError("failed", "The server refused the connection for an unrecognised reason. Check that this is a MySQL or MariaDB server.");
}

/** Errors about the connection rather than about the statement. */
const CONNECTION_ERRORS = new Set([1040, 1044, 1045, 1049, 1053, 1129, 1130, 1203, 1226, 1698, 1820, 1862, 1927, 3118, 3159, 4151]);

/** MySQL names no position, but quotes the text it stopped at and counts lines. That is enough to find it. */
function locate(message: string, sql: string): number | null {
  const near = /near '([\s\S]*)' at line (\d+)$/.exec(message);
  if (near) {
    if (!near[1]) return sql.trimEnd().length;
    const line = Number(near[2]);
    for (let at = sql.indexOf(near[1]); at >= 0; at = sql.indexOf(near[1], at + 1)) if (lineAndColumn(sql, at).line === line) return at;
    return null;
  }
  const name = /^(?:Unknown column|Unknown table|Table|FUNCTION|Column) '?([^' ]+)'?/i.exec(message)?.[1];
  if (!name) return null;
  const places = (word: string) => [...sql.matchAll(new RegExp(`(?<![\\w$])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w$])`, "gi"))].map((m) => m.index);
  // Point only when there is one candidate. A guess would send people to the wrong place.
  for (const word of [name, name.split(".").at(-1)!]) {
    const found = places(word);
    if (found.length === 1) return found[0];
  }
  return null;
}

/** Says the same with less noise, and without the user's name and address. */
function readable(message: string): string {
  const near = /the right syntax to use near '([\s\S]*)' at line \d+$/.exec(message);
  if (near) {
    const text = near[1].split("\n")[0].trim();
    return text ? `Syntax error near “${text.length > 40 ? `${text.slice(0, 40)}…` : text}”.` : "Syntax error: the statement ends too early.";
  }
  const denied = /^(.+?) command denied to user .+? for (\w+) (.+)$/.exec(message);
  if (denied) return `Permission denied: this user can't ${denied[1]} on ${denied[2]} ${denied[3]}.`;
  if (/^Access denied/.test(message)) return "Permission denied: this user doesn't have the privilege for this statement.";
  const check = /^CONSTRAINT `(?:.+\.)?(.+?)` failed for /.exec(message);
  if (check) return `Check constraint '${check[1]}' is violated.`;
  return message.replace(/^./, (c) => c.toUpperCase());
}

/** Maps a failed statement. Positions refer to `sql`. */
export function toQueryError(error: unknown, sql = ""): AppError {
  if (error instanceof AppError) return error;
  const e = (error ?? {}) as MysqlLike;
  // Neither the server nor the driver said this, so it's a fault of ours. Don't blame the connection for it.
  if (!e.errno && !e.code && !e.fatal) throw error;
  if (!e.errno || !e.sqlState || e.fatal || CONNECTION_ERRORS.has(e.errno)) return toConnectionError(error);
  if (e.errno === 3024 || e.errno === 1969 || e.errno === 1317) return new AppError("timeout", "The query ran past its time limit and was stopped.");
  if (e.errno === 1792) return new AppError("write_blocked", "This statement changes data, and the connection is read-only.");
  const message = e.message ?? "The query failed.";
  const position = sql ? locate(message, sql) : null;
  const at = position === null ? null : lineAndColumn(sql, position);
  const hint = e.errno === 1055 ? "Every selected column must be in GROUP BY or inside a function such as MAX()."
    : e.errno === 1290 && /read[-_ ]only/i.test(message) ? "This server is a replica or has writes turned off." : null;
  return new AppError("query", readable(message), {
    sql: { position, line: at?.line ?? null, column: at?.column ?? null, detail: null, hint, sqlState: e.sqlState },
  });
}
