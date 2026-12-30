import "server-only";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const isProduction = process.env.NODE_ENV === "production";
const flag = (value: string | undefined, fallback: boolean) =>
  value === undefined || value === "" ? fallback : value === "1" || value.toLowerCase() === "true";

const dataDir = path.resolve(/* turbopackIgnore: true */ process.env.QUARRY_DATA_DIR || path.join(process.cwd(), ".data"));

function loadKey(): Buffer {
  const configured = process.env.QUARRY_ENCRYPTION_KEY;
  if (configured) {
    const key = Buffer.from(configured, "base64");
    if (key.length !== 32) throw new Error("QUARRY_ENCRYPTION_KEY must be 32 bytes, base64 encoded. Generate one with: openssl rand -base64 32");
    return key;
  }
  if (isProduction) throw new Error("QUARRY_ENCRYPTION_KEY is required in production. Generate one with: openssl rand -base64 32");
  // Development only: keep a local key so saved connections survive restarts.
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = path.join(dataDir, "dev-encryption.key");
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString("base64"), { mode: 0o600 });
  return Buffer.from(readFileSync(file, "utf8"), "base64");
}

let key: Buffer | undefined;

export const env = {
  isProduction,
  dataDir,
  /** The one folder whose SQLite files may be opened. Every account can open all of them. */
  sqliteDir: path.resolve(/* turbopackIgnore: true */ process.env.QUARRY_SQLITE_DIR || path.join(dataDir, "sqlite")),
  /** Loaded on first use so `next build` doesn't need the secret. */
  get encryptionKey() {
    return (key ??= loadKey());
  },
  /** Local databases are the normal case in development and an SSRF hole when hosted. */
  allowPrivateNetworks: flag(process.env.QUARRY_ALLOW_PRIVATE_NETWORKS, !isProduction),
  /** Set by the helper, which only opens databases on the computer it runs on unless told otherwise. */
  onlyThisComputer: flag(process.env.QUARRY_ONLY_THIS_COMPUTER, false),
  allowSignups: flag(process.env.QUARRY_ALLOW_SIGNUPS, true),
  /** Only trust X-Forwarded-For when a proxy you control sets it. */
  trustProxy: flag(process.env.QUARRY_TRUST_PROXY, false),
  secureCookies: flag(process.env.QUARRY_SECURE_COOKIES, isProduction),
};
