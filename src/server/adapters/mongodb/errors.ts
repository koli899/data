import "server-only";
import type { SslMode } from "@/shared/connection";
import { ShellSyntaxError } from "@/shared/mongo/parse";
import { lineAndColumn } from "@/shared/sql";
import { AppError, ConnectionError } from "../../http/errors";

type MongoLike = {
  name?: string; code?: number | string; codeName?: string; message?: string; cause?: unknown; errInfo?: unknown;
  reason?: { servers?: Map<string, { error?: unknown }> }; result?: { insertedCount?: number; modifiedCount?: number; deletedCount?: number };
};
const as = (error: unknown) => (error ?? {}) as MongoLike;
/** Values keep their stored type, and in part of the errors that includes the code. */
const codeOf = ({ code }: MongoLike) => (code !== null && typeof code === "object" ? Number(code) : code);

/** The driver wraps what happened in several layers. The innermost ones say what it was. */
function* layers(error: unknown): Generator<MongoLike> {
  const seen = new Set<unknown>();
  const queue = [error];
  while (queue.length && seen.size < 20) {
    const now = queue.shift();
    if (!now || typeof now !== "object" || seen.has(now)) continue;
    seen.add(now);
    yield now as MongoLike;
    queue.push(as(now).cause, ...[...(as(now).reason?.servers?.values?.() ?? [])].map((s) => s.error));
  }
}

const LOGIN = new Set<unknown>([18, 8000]);
export const isWrongLogin = (error: unknown) => [...layers(error)].some((e) => LOGIN.has(codeOf(e)));
/** The server knows nobody by this connection, and only answers people it knows. */
export const needsLogin = (error: unknown) => [...layers(error)].some((e) => codeOf(e) === 13 && /requires authentication/i.test(e.message ?? ""));
/** The server used to be the primary of its set, and another one has taken over. */
const STALE = new Set<unknown>([10107, 13435, 11602, 189, 91, 11600, 13436]);
export const isStalePrimary = (error: unknown) => [...layers(error)].some((e) => STALE.has(codeOf(e)));

const TLS_CODES = /^(ERR_TLS|ERR_SSL|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO|CERT_|HOSTNAME_MISMATCH|EPROTO)/;

/** Maps driver and server errors to a state and advice. The raw message is never passed on: it can name the user and address. */
export function toConnectionError(error: unknown, sslMode?: SslMode): AppError {
  if (error instanceof AppError) return error;
  const all = [...layers(error)];
  const codes = all.map((e) => String(codeOf(e) ?? "")), is = (test: RegExp) => codes.some((c) => test.test(c));
  const said = (test: RegExp) => all.some((e) => test.test(e.message ?? ""));
  if (isWrongLogin(error)) return new ConnectionError("auth_failed", "The server rejected this username and password. If the user was created in another database, enter its name under Sign-in database.");
  if (all.some((e) => codeOf(e) === 13)) return new ConnectionError("auth_failed", needsLogin(error) ? "This server asks for a username and password." : "This user isn't allowed to open this database.");
  if (is(/^ECONNREFUSED$/)) return new ConnectionError("refused", "Nothing is accepting connections on this host and port. Check the port and that the database is running.");
  if (is(/^(ENOTFOUND|EAI_AGAIN)$/)) return new ConnectionError("host_not_found", "The host name could not be found.");
  if (is(TLS_CODES) || said(/certificate/i)) return new ConnectionError("ssl_error", sslMode === "verify-full" ? "The server's certificate couldn't be verified. Add its CA certificate, or set SSL to Require to skip verification." : "The server and Quarry couldn't agree on an encrypted connection. Set SSL to Off if the server doesn't use it.");
  if (is(/^(ETIMEDOUT|EHOSTUNREACH|ENETUNREACH)$/) || all.some((e) => /Timeout/.test(e.name ?? ""))) return new ConnectionError("timeout", "The server didn't answer in time. A firewall or IP access list is the usual cause.");
  if (all.some((e) => /Compatibility/.test(e.name ?? ""))) return new ConnectionError("failed", "This server is too old. Quarry works with MongoDB 5.0 or later.");
  if (is(/^(ECONNRESET|EPIPE)$/) || all.some((e) => /Network/.test(e.name ?? ""))) {
    return sslMode === "disable" ? new ConnectionError("ssl_error", "The server hung up at once. It probably only accepts encrypted connections, so set SSL to Require. Otherwise, check that this is a MongoDB server.")
      : sslMode === "require" || sslMode === "verify-full" ? new ConnectionError("ssl_error", "The server hung up when Quarry asked for encryption. Set SSL to Off or Prefer, or check that this is a MongoDB server.")
      : new ConnectionError("lost", "The connection dropped. Check that this is a MongoDB server, then reconnect.");
  }
  if (all.some((e) => codeOf(e) === 10107)) return new ConnectionError("lost", "This server can't take changes, because another one is the primary of its replica set. Connect to that one, or list every server of the set as the host. If the primary has only just changed, try again.");
  if (isStalePrimary(error)) return new ConnectionError("lost", "The server is shutting down, or another one has taken over. Try again in a moment.");
  return new ConnectionError("failed", "The server refused the connection for an unrecognised reason. Check that this is a MongoDB server.");
}

/** The server names what it stumbled over but not where. Point only when it's there once. A guess would send people to the wrong place. */
function locate(message: string, text: string): number | null {
  const name = /(\$[A-Za-z]\w*)/.exec(message)?.[1] ?? /(?:unknown (?:argument|field|option)[^']*|field )'([^']+)'/i.exec(message)?.[1];
  if (!name) return null;
  const found = [...text.matchAll(new RegExp(`(?<![\\w$])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w$])`, "g"))];
  return found.length === 1 ? found[0].index : null;
}

/** Which rule a document broke, from the tree of reasons the server sends along. */
function brokenRule(info: unknown): string | null {
  const reasons: string[] = [];
  const walk = (node: unknown, path: string) => {
    if (Array.isArray(node)) return node.forEach((n) => walk(n, path));
    if (!node || typeof node !== "object" || reasons.length > 4) return;
    const n = node as Record<string, unknown>;
    const here = typeof n.propertyName === "string" ? (path ? `${path}.${n.propertyName}` : n.propertyName) : path;
    if (Array.isArray(n.missingProperties)) reasons.push(`${n.missingProperties.map((m) => (here ? `${here}.${m}` : m)).join(", ")} is missing`);
    else if (typeof n.reason === "string" && here) reasons.push(`${here}: ${n.reason}`);
    for (const key of ["details", "schemaRulesNotSatisfied", "propertiesNotSatisfied", "clausesNotSatisfied"]) walk(n[key], here);
  };
  walk(info, "");
  return reasons.length ? `${[...new Set(reasons)].join("; ")}.` : null;
}

function readable(message: string): string {
  const denied = /^not authorized on (\S+) to execute command \{\s*(\w+)/.exec(message);
  if (denied) return `Permission denied: this user can't run ${denied[2]} on ${denied[1]}.`;
  const twice = /E11000 duplicate key error collection: \S+ index: (\S+) dup key: ([\s\S]+)$/.exec(message);
  if (twice) return `Another document already has ${twice[2]}, and the index ${twice[1]} allows it only once.`;
  // The first part says which command was running, and the last part what went wrong.
  const text = message.replace(/^(?:Executor error during \w+ command|PlanExecutor error during \w+|Error in specification[^:]*|\w+ failed) ?:: caused by :: /, "").trim();
  return text.replace(/^[a-z]/, (c) => c.toUpperCase()).slice(0, 1_200);
}

export function toQueryError(error: unknown, text?: string): AppError {
  if (error instanceof AppError) return error;
  const place = (position: number | null, extra: { detail?: string | null; hint?: string | null; sqlState?: string | null } = {}) => ({
    sql: { position, ...(position !== null && text ? lineAndColumn(text, position) : { line: null, column: null }), detail: null, hint: null, sqlState: null, ...extra },
  });
  if (error instanceof ShellSyntaxError) return new AppError("query", error.message, place(error.position, { hint: error.hint }));
  const { name = "", codeName = null, message = "", errInfo, result } = as(error), code = codeOf(as(error));
  if (code === 50 || code === 262) return new AppError("timeout", "The query ran past its time limit and was stopped.");
  if (code === 11601 || code === 237 || code === 43) return new AppError("cancelled", "The query was stopped on the server.");
  if (/Network|ServerSelection|PoolClosed|PoolCleared|WaitQueue|NotConnected|ExpiredSession/.test(name) || isStalePrimary(error) || code === 18 || needsLogin(error)) return toConnectionError(error);
  if (/^(Mongo|BSON)/.test(name)) {
    const saved = (result?.insertedCount ?? 0) + (result?.modifiedCount ?? 0) + (result?.deletedCount ?? 0);
    const detail = [code === 121 ? brokenRule(errInfo) : null, saved ? `${saved} ${saved === 1 ? "change was" : "changes were"} made before this one failed.` : null].filter(Boolean).join(" ") || null;
    // Changing the rules of a collection takes more than the right to write to it.
    const hint = code === 13 && /\bcollMod\b/.test(message) ? "The role dbAdmin allows it." : null;
    return new AppError("query", code === 121 ? "The document breaks a rule of this collection." : readable(message), place(text ? locate(message, text) : null, { detail, hint, sqlState: codeName ?? null }));
  }
  throw error;
}
