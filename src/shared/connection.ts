import { z } from "zod";
import { ENGINES } from "./engines";
import type { EngineId } from "./metadata";

export const SSL_MODES = ["prefer", "disable", "require", "verify-full"] as const;
export type SslMode = (typeof SSL_MODES)[number];

export const CONNECTION_COLORS = [1, 2, 3, 4, 5, 6] as const;

const base = {
  name: z.string().trim().min(1, "Give this connection a name").max(60),
  engine: z.enum(["postgres", "mysql", "mariadb", "sqlite", "mssql", "mongodb"]),
  host: z.string().trim().min(1, "Enter a host").max(253).regex(/^[^\s/@?#]+$/, "Enter only the host name or IP address"),
  port: z.coerce.number({ error: "Enter a port" }).int().min(1, "Use a port from 1 to 65535").max(65535, "Use a port from 1 to 65535"),
  database: z.string().trim().min(1, "Enter a database name").max(128),
  username: z.string().trim().min(1, "Enter a username").max(128),
  sslMode: z.enum(SSL_MODES),
  sslCa: z.string().max(20_000).optional(),
  color: z.coerce.number().int().min(1).max(6).default(1),
  allowWrites: z.boolean().default(false),
};

export const connectionInput = z.object({ ...base, password: z.string().max(1024) });
/** On edit, an omitted password keeps the stored one. */
export const connectionUpdate = z.object({ ...base, password: z.string().max(1024).optional() }).partial();
/** Testing an edited connection may reuse the stored password by id. */
export const connectionTest = connectionInput
  .omit({ name: true, password: true })
  .extend({ password: z.string().max(1024).optional(), connectionId: z.string().optional() });

export type ConnectionInput = z.infer<typeof connectionInput>;
export type ConnectionFormValues = z.input<typeof connectionInput>;

/** What the browser is allowed to know. There is deliberately no password field. */
export type ConnectionDto = {
  id: string;
  name: string;
  engine: EngineId;
  host: string;
  port: number;
  database: string;
  username: string;
  sslMode: SslMode;
  hasCa: boolean;
  color: number;
  allowWrites: boolean;
  isSample: boolean;
  createdAt: string;
  lastConnectedAt: string | null;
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
  unsupported: { label: "Engine not supported yet", tone: "warn" },
  failed: { label: "Connection failed", tone: "danger" },
} as const satisfies Record<string, { label: string; tone: "neutral" | "ok" | "danger" | "warn" }>;

export type ConnectionState = keyof typeof CONNECTION_STATES;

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

/**
 * Parses a connection URL without `new URL`, which rejects the unescaped
 * characters people really have in passwords (#, /, %, @).
 */
export function parseConnectionUrl(raw: string): ParsedUrl | null {
  const input = raw.trim().replace(/^(['"])(.*)\1$/, "$2").replace(/^psql\s+/, "").replace(/^(['"])(.*)\1$/, "$2");
  const match = /^([a-z][a-z0-9+]*):(?:\/\/)?(.*)$/i.exec(input);
  if (!match) return null;
  const scheme = match[1].toLowerCase();
  const engine = ENGINES.find((e) => e.schemes.includes(scheme));
  if (!engine) return null;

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

  const hostMatch = /^(\[[^\]]+\]|[^:]*)(?::(\d+))?$/.exec(authority.split(",")[0]);
  if (!hostMatch) return null;

  const params = new URLSearchParams(query);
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
