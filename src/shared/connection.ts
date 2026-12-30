import { z } from "zod";
import { ENGINES } from "./engines";
import type { LocalKind } from "./local";
import type { EngineId } from "./metadata";

export const SSL_MODES = ["prefer", "disable", "require", "verify-full"] as const;
export type SslMode = (typeof SSL_MODES)[number];

export const CONNECTION_COLORS = [1, 2, 3, 4, 5, 6] as const;

/** Every engine but SQLite, which is a file on the app's own server, needs an address and a user. */
export const isFile = (engine: EngineId) => engine === "sqlite";
export const NO_SERVER = { host: "", port: 0, username: "", sslMode: "disable" } as const;

/** A MongoDB connection without a port is a mongodb+srv address: DNS says which servers there are. */
export const isSrv = (c: { engine: EngineId; port: number | string }) => c.engine === "mongodb" && Number(c.port) === 0;
const ONE_HOST = /^(?:\[([\da-f:.]+)\]|([\w.-]+))(?::(\d{1,5}))?$/i;
/** "a.example.com, b.example.com:27018" as separate servers, or null when a part isn't a host. */
export function splitHosts(hosts: string, port: number): { host: string; port: number }[] | null {
  const out: { host: string; port: number }[] = [];
  for (const part of hosts.split(",").map((p) => p.trim()).filter(Boolean)) {
    // A bare IPv6 address has colons of its own.
    const m = /^[\da-f:.]*:[\da-f:.]*:[\da-f:.]*$/i.test(part) ? [part, part, "", ""] : ONE_HOST.exec(part);
    if (!m) return null;
    out.push({ host: m[1] || m[2], port: m[3] ? Number(m[3]) : port });
  }
  return out.length && out.every((h) => h.port > 0 && h.port <= 65535) ? out : null;
}

const fields = z.object({
  name: z.string().trim().min(1, "Give this connection a name").max(60),
  engine: z.enum(["postgres", "mysql", "mariadb", "sqlite", "mssql", "mongodb"]),
  host: z.string().trim().max(1000).transform((h) => h.replace(/\s*,\s*/g, ",")).pipe(z.string().regex(/^[^\s/@?#]*$/, "Enter only the host name or IP address")),
  port: z.coerce.number({ error: "Enter a port" }).int().min(0, "Use a port from 1 to 65535").max(65535, "Use a port from 1 to 65535"),
  /** For SQLite, the file. */
  database: z.string().trim().max(1000),
  username: z.string().trim().max(128),
  /** Only for MongoDB: the database that holds the user. Empty means finding out. */
  authSource: z.string().trim().max(64).optional(),
  sslMode: z.enum(SSL_MODES),
  sslCa: z.string().max(20_000).optional(),
  color: z.coerce.number().int().min(1).max(6).default(1),
  allowWrites: z.boolean().default(false),
});
const keptPassword = z.string().max(1024).optional();

type Address = { engine: EngineId; host: string; port: number; database: string; username: string };
/** What's missing from an address, by field. It depends on the engine, so no single field can tell. */
export function missingFields(v: Address): Partial<Record<keyof Address, string>> {
  if (isFile(v.engine)) return v.database ? {} : { database: "Choose a file" };
  // MongoDB can run without users, and a test can list the databases to choose from.
  if (v.engine === "mongodb") return v.host ? {} : { host: "Enter a host" };
  return {
    ...(!v.host && { host: "Enter a host" }), ...(!v.port && { port: "Use a port from 1 to 65535" }),
    ...(!v.database && { database: "Enter a database name" }), ...(!v.username && { username: "Enter a username" }),
  };
}
const complete = (v: Address, ctx: z.RefinementCtx) => {
  for (const [name, message] of Object.entries(missingFields(v))) ctx.addIssue({ code: "custom", path: [name], message });
};

export const connectionInput = fields.extend({ password: z.string().max(1024) }).superRefine(complete);
/** On edit, an omitted password keeps the stored one. */
export const connectionForm = fields.extend({ password: keptPassword }).superRefine(complete);
export const connectionUpdate = fields.extend({ password: keptPassword }).partial();
/** Testing an edited connection may reuse the stored password by id. */
export const connectionTest = fields.omit({ name: true }).extend({ password: keptPassword, connectionId: z.string().optional() }).superRefine(complete);

export type ConnectionInput = z.infer<typeof connectionInput>;

/** What the browser is allowed to know. There is deliberately no password field. */
export type ConnectionDto = {
  id: string;
  name: string;
  engine: EngineId;
  host: string;
  port: number;
  database: string;
  username: string;
  /** Empty when it was left for the app to find out. */
  authSource: string;
  sslMode: SslMode;
  hasCa: boolean;
  color: number;
  allowWrites: boolean;
  isSample: boolean;
  /** Kept in this browser and unknown to the app's server. Absent for every other connection. */
  local?: LocalKind;
  createdAt: string;
  lastConnectedAt: string | null;
};

/** Copies and pasted structures have no address or password to change. */
export const hasSettings = (c: Pick<ConnectionDto, "isSample" | "local">) => !c.isSample && c.local !== "copy" && c.local !== "structure";

/** Where a connection leads, for people to read. */
export const placeOf = (c: Pick<ConnectionDto, "engine" | "host" | "port" | "database" | "username" | "local">) =>
  c.local === "copy" || c.local === "structure" || isFile(c.engine) ? c.database : `${c.username && `${c.username}@`}${c.host}${isSrv(c) || c.host.includes(",") ? "" : `:${c.port}`}/${c.database}`;

/** A SQLite file that the app may open. The name is its path inside the server's folder. */
export type SqliteFile = { name: string; sizeBytes: number };
export type SqliteFiles = {
  files: SqliteFile[];
  /** More files are there than are listed. */
  more: boolean;
  /** Where to put files. Only shown in development: visitors of a hosted copy have no use for it. */
  folder: string | null;
};

export const CONNECTION_STATES = {
  connecting: { label: "Connecting", tone: "neutral" },
  connected: { label: "Connected", tone: "ok" },
  auth_failed: { label: "Authentication failed", tone: "danger" },
  timeout: { label: "Connection timed out", tone: "danger" },
  refused: { label: "Connection refused", tone: "danger" },
  lost: { label: "Connection lost", tone: "danger" },
  host_not_found: { label: "Host not found", tone: "danger" },
  database_missing: { label: "Database not found", tone: "danger" },
  ssl_error: { label: "SSL error", tone: "danger" },
  blocked: { label: "Blocked by network policy", tone: "warn" },
  overloaded: { label: "Too many connections", tone: "warn" },
  wrong_engine: { label: "Different database engine", tone: "warn" },
  file_missing: { label: "File not found", tone: "danger" },
  file_outside: { label: "Outside the allowed folder", tone: "warn" },
  file_unreadable: { label: "File can't be opened", tone: "danger" },
  unsupported: { label: "Engine not supported yet", tone: "warn" },
  helper_missing: { label: "Helper isn't running", tone: "warn" },
  helper_blocked: { label: "Blocked by this browser", tone: "warn" },
  locked: { label: "Password needed", tone: "warn" },
  failed: { label: "Connection failed", tone: "danger" },
} as const satisfies Record<string, { label: string; tone: "neutral" | "ok" | "danger" | "warn" }>;

export type ConnectionState = keyof typeof CONNECTION_STATES;

/** A copy and a pasted structure are always there, so "Connected" would say the wrong thing. */
export const stateLabel = (state: ConnectionState, c: Pick<ConnectionDto, "local"> | undefined) =>
  state === "connected" && c?.local === "copy" ? "Copy in this browser" : state === "connected" && c?.local === "structure" ? "Structure only" : CONNECTION_STATES[state].label;

export type ConnectionReport = {
  state: ConnectionState;
  /** Plain-language explanation and what to try. Never includes credentials. */
  message: string;
  latencyMs: number | null;
  version: string | null;
  encrypted: boolean | null;
  /** The role can write. Used to recommend a read-only role. */
  canWrite: boolean | null;
  /** With the state wrong_engine: what the server really is. */
  actual?: EngineId;
  /** MongoDB: the database that turned out to hold the user. */
  authSource?: string;
  /** With the state database_missing: those that do exist, as far as this user may know. */
  databases?: string[];
};

export type ParsedUrl = {
  engine: EngineId;
  host: string;
  port: number | null;
  database: string;
  username: string;
  password: string;
  sslMode: SslMode | null;
  provider: string | null;
  authSource?: string;
};

const PROVIDERS: [RegExp, string][] = [
  [/\.supabase\.(co|com)$/i, "Supabase"],
  [/\.neon\.tech$/i, "Neon"],
  [/\.rds\.amazonaws\.com$/i, "Amazon RDS"],
  [/\.(railway\.app|rlwy\.net)$/i, "Railway"],
  [/\.render\.com$/i, "Render"],
  [/\.database\.azure\.com$/i, "Azure"],
  [/\.aivencloud\.com$/i, "Aiven"],
  [/\.db\.ondigitalocean\.com$/i, "DigitalOcean"],
  [/\.(timescaledb\.io|tsdb\.cloud\.timescale\.com)$/i, "Timescale"],
  [/\.psdb\.cloud$/i, "PlanetScale"],
  [/\.mongodb\.net$/i, "MongoDB Atlas"],
];

export function detectProvider(host: string): string | null {
  return PROVIDERS.find(([pattern]) => pattern.test(host))?.[1] ?? null;
}

const decode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/** The usual endings of a SQLite file. */
export const SQLITE_NAME = /\.(db3?|sqlite3?|s3db|sl3)$/i;

/** file:./shop.db, sqlite:///shop.db and the like. What follows the scheme is a path, so there is no host or user in it. */
const fileUrl = (rest: string) => fileAt(decode(rest.split("?")[0]).replace(/^\/\/(?:localhost(?=\/))?/, ""));
function fileAt(path: string): ParsedUrl {
  const database = path.replace(/^(?:\.\/)+/, "").replace(/^\/(?=[a-z]:)/i, "");
  return { engine: "sqlite", ...NO_SERVER, database, password: "", provider: null };
}

/**
 * Parses a connection URL without `new URL`, which rejects the unescaped
 * characters people really have in passwords (#, /, %, @).
 */
export function parseConnectionUrl(raw: string): ParsedUrl | null {
  const input = raw.trim().replace(/^(['"])(.*)\1$/, "$2").replace(/^psql\s+/, "").replace(/^(['"])(.*)\1$/, "$2");
  // A path without a scheme, as copied from a file manager. C:\shop.db has a colon too.
  if (SQLITE_NAME.test(input) && !/^[a-z][a-z0-9+]+:/i.test(input)) return fileAt(input);
  const match = /^([a-z][a-z0-9+]*):(?:\/\/)?(.*)$/i.exec(input);
  if (!match) return null;
  const scheme = match[1].toLowerCase();
  const engine = ENGINES.find((e) => e.schemes.includes(scheme));
  if (!engine) return null;
  if (isFile(engine.id)) return fileUrl(input.slice(match[1].length + 1));

  let rest = match[2];
  let userinfo = "";
  // The last @ before the query separates credentials from the host.
  const queryStart = rest.lastIndexOf("?");
  const at = rest.lastIndexOf("@", queryStart > rest.lastIndexOf("@") ? queryStart : undefined);
  if (at >= 0) {
    userinfo = rest.slice(0, at);
    rest = rest.slice(at + 1);
  }
  const [location, query = ""] = rest.split("?", 2);
  const slash = location.indexOf("/");
  const authority = slash >= 0 ? location.slice(0, slash) : location;
  const database = slash >= 0 ? location.slice(slash + 1) : "";
  const colon = userinfo.indexOf(":");
  const params = new URLSearchParams(query);
  if (engine.id === "mongodb") return mongoUrl(scheme, authority, decode(database), userinfo, params);

  const hostMatch = /^(\[[^\]]+\]|[^:]*)(?::(\d+))?$/.exec(authority.split(",")[0]);
  if (!hostMatch) return null;

  // MySQL tools write ssl-mode=VERIFY_IDENTITY, and PlanetScale ssl={"rejectUnauthorized":true}.
  const given = [...params].find(([key]) => /^ssl-?mode$/i.test(key))?.[1] ?? params.get("ssl") ?? params.get("useSSL") ?? "";
  const ssl = /"rejectUnauthorized"\s*:\s*true/.test(given) ? "verify-full" : /"rejectUnauthorized"/.test(given) ? "require" : given.toLowerCase().replaceAll("_", "-");
  const sslMode: SslMode | null =
    ssl === "disable" || ssl === "disabled" || ssl === "false" ? "disable"
    : ssl === "require" || ssl === "required" || ssl === "true" || ssl === "no-verify" ? "require"
    : ssl === "verify-full" || ssl === "verify-ca" || ssl === "verify-identity" ? "verify-full"
    : ssl === "prefer" || ssl === "preferred" || ssl === "allow" ? "prefer"
    : null;

  const host = hostMatch[1].replace(/^\[|\]$/g, "");
  return {
    engine: engine.id,
    host,
    port: hostMatch[2] ? Number(hostMatch[2]) : engine.defaultPort,
    database: decode(database),
    username: decode(colon >= 0 ? userinfo.slice(0, colon) : userinfo),
    password: colon >= 0 ? decode(userinfo.slice(colon + 1)) : "",
    sslMode,
    provider: detectProvider(host),
  };
}

/** A set of servers can be named one by one, or by a DNS record. Encryption works the other way round from Postgres: asking for it also asks for a check. */
function mongoUrl(scheme: string, authority: string, database: string, userinfo: string, params: URLSearchParams): ParsedUrl | null {
  const srv = scheme === "mongodb+srv", hosts = splitHosts(authority, 27017);
  if (!hosts || (srv && hosts.length > 1)) return null;
  const on = (name: string) => params.get(name)?.toLowerCase();
  const wanted = on("tls") ?? on("ssl") ?? (srv ? "true" : null);
  const unchecked = ["tlsinsecure", "tlsallowinvalidcertificates", "tlsallowinvalidhostnames"].some((name) => [...params].some(([key, value]) => key.toLowerCase() === name && value.toLowerCase() === "true"));
  const colon = userinfo.indexOf(":"), [{ host, port }] = hosts;
  const show = (h: { host: string; port: number }) => `${h.host.includes(":") ? `[${h.host}]` : h.host}${h.port === 27017 ? "" : `:${h.port}`}`;
  return {
    engine: "mongodb", host: hosts.length > 1 ? hosts.map(show).join(",") : host, port: srv ? 0 : hosts.length > 1 ? 27017 : port, database,
    username: decode(colon >= 0 ? userinfo.slice(0, colon) : userinfo), password: colon >= 0 ? decode(userinfo.slice(colon + 1)) : "",
    sslMode: wanted === "true" ? (unchecked ? "require" : "verify-full") : wanted === "false" ? "disable" : null,
    provider: detectProvider(host), authSource: params.get("authSource") ?? "",
  };
}
