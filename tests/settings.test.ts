import { randomBytes } from "node:crypto";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BRAND } from "@/shared/brand";

const NAMES = ["ENCRYPTION_KEY", "DATA_DIR", "SQLITE_DIR", "ALLOW_PRIVATE_NETWORKS", "ALLOW_SIGNUPS", "TRUST_PROXY", "SECURE_COOKIES"];
const load = async (settings: Record<string, string>) => {
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
  return (await import("@/server/env")).env;
};
beforeEach(() => {
  vi.resetModules();
  for (const name of NAMES) for (const prefix of ["USEQUERY", "QUARRY"]) vi.stubEnv(`${prefix}_${name}`, undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("settings after the app was renamed", () => {
  const old = randomBytes(32), now = randomBytes(32);

  it("still reads every old name, so an update doesn't lose the key, the data or a restriction", async () => {
    const env = await load({
      QUARRY_ENCRYPTION_KEY: old.toString("base64"), QUARRY_DATA_DIR: "/srv/data", QUARRY_SQLITE_DIR: "/srv/files",
      QUARRY_ALLOW_PRIVATE_NETWORKS: "false", QUARRY_ALLOW_SIGNUPS: "false", QUARRY_TRUST_PROXY: "true", QUARRY_SECURE_COOKIES: "true",
    });
    expect(env.encryptionKey.equals(old)).toBe(true);
    expect(env).toMatchObject({ dataDir: path.resolve("/srv/data"), sqliteDir: path.resolve("/srv/files"), allowPrivateNetworks: false, allowSignups: false, trustProxy: true, secureCookies: true });
  });

  it("prefers the new name, unless it was left empty", async () => {
    const env = await load({ USEQUERY_ENCRYPTION_KEY: now.toString("base64"), QUARRY_ENCRYPTION_KEY: old.toString("base64"), USEQUERY_ALLOW_SIGNUPS: "true", QUARRY_ALLOW_SIGNUPS: "false", USEQUERY_DATA_DIR: "", QUARRY_DATA_DIR: "/srv/data" });
    expect(env.encryptionKey.equals(now)).toBe(true);
    expect(env).toMatchObject({ allowSignups: true, dataDir: path.resolve("/srv/data") });
  });

  it("goes by its new name", () => expect(BRAND.name).toBe("UseQuery"));
});
