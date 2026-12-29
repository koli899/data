import "server-only";
import { ConnectionError } from "../../http/errors";

/**
 * MariaDB began as a copy of MySQL and still speaks its language, so one adapter
 * serves both. How each server is set up is described here. The catalogs differ
 * more, and introspect.ts asks `engine` where they do.
 */
export type Flavor = {
  engine: "mysql" | "mariadb";
  label: string;
  /** The oldest version with everything Quarry relies on. */
  oldest: [major: number, minor: number, patch: number];
  /** Assignments for SET that begin every session. */
  readOnly: string;
  timeLimit(ms: number): string;
  /** Lists the grants that are in effect, including those that come with a role. */
  grants(roles: string | null): string;
  vectorText: string;
};

export const MYSQL: Flavor = {
  engine: "mysql", label: "MySQL", oldest: [8, 0, 16],
  readOnly: "@@SESSION.transaction_read_only = 1",
  timeLimit: (ms) => `@@SESSION.max_execution_time = ${Math.round(ms)}`,
  // The list of roles comes from the server already quoted.
  grants: (roles) => `SHOW GRANTS FOR CURRENT_USER()${roles && roles !== "NONE" ? ` USING ${roles}` : ""}`,
  vectorText: "VECTOR_TO_STRING",
};

export const MARIADB: Flavor = {
  engine: "mariadb", label: "MariaDB", oldest: [10, 5, 0],
  // The name MySQL uses only arrived in MariaDB 11.1. This one works everywhere.
  readOnly: "@@SESSION.tx_read_only = 1",
  timeLimit: (ms) => `@@SESSION.max_statement_time = ${ms / 1000}`,
  grants: () => "SHOW GRANTS",
  vectorText: "VEC_ToText",
};

const numbers = (version: string) => version.split(".").map(Number);
export const atLeast = (version: string, [major, minor, patch]: Flavor["oldest"]) => {
  const [a = 0, b = 0, c = 0] = numbers(version);
  return a !== major ? a > major : b !== minor ? b > minor : c >= patch;
};

/** Reads what SELECT VERSION() said. A server that is too old, or isn't what it was taken for, gets a clear answer instead of odd failures. */
export function readVersion(raw: string, flavor: Flavor): string {
  if (/tidb/i.test(raw)) throw new ConnectionError("unsupported", `This server is TiDB, not ${flavor.label}. Quarry doesn't support TiDB yet.`);
  // Many hosts call MariaDB "MySQL", so this mix-up is common and easy to put right.
  const real = /mariadb/i.test(raw) ? MARIADB : MYSQL;
  if (real !== flavor) throw new ConnectionError("wrong_engine", `This server is ${real.label}, not ${flavor.label}. Choose ${real.label} as the engine and connect again.`, real.engine);
  const version = /^\d+\.\d+\.\d+/.exec(raw)?.[0] ?? raw;
  if (!atLeast(version, flavor.oldest)) {
    throw new ConnectionError("unsupported", `This server runs ${flavor.label} ${version}. Quarry needs ${flavor.label} ${flavor.oldest.join(".").replace(/\.0$/, "")} or newer.`);
  }
  return version;
}

/** @@read_only prints as 0 or 1, and as OFF or ON since MariaDB 12. */
export const isOn = (value: string | null) => value !== null && !/^(0|OFF)$/i.test(value);
