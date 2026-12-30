import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { toDto } from "@/server/services/connections";
import { open, seal } from "@/server/security/crypto";
import { classifyAddress, resolveTarget } from "@/server/security/network-guard";
import { rateLimit } from "@/server/security/rate-limit";

beforeAll(() => {
  process.env.USEQUERY_ENCRYPTION_KEY = randomBytes(32).toString("base64");
});

describe("credential encryption", () => {
  it("round-trips and never repeats a ciphertext", () => {
    const a = seal("hunter2", "conn-1");
    expect(open(a, "conn-1")).toBe("hunter2");
    expect(a).not.toContain("hunter2");
    expect(seal("hunter2", "conn-1")).not.toBe(a);
  });
  it("fails when moved to another connection or modified", () => {
    const sealed = seal("hunter2", "conn-1");
    expect(() => open(sealed, "conn-2")).toThrow();
    const parts = sealed.split(".");
    parts[3] = (parts[3][0] === "A" ? "B" : "A") + parts[3].slice(1);
    expect(() => open(parts.join("."), "conn-1")).toThrow();
  });
});

describe("network guard", () => {
  it.each(["169.254.169.254", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::", "fe80::1", "fd00:ec2::254", "::ffff:169.254.169.254", "64:ff9b::a9fe:a9fe", "2002:a9fe:a9fe::1", "junk"])(
    "always forbids %s", (ip) => expect(classifyAddress(ip)).toBe("forbidden"));
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "100.64.0.1", "::1", "fd12::1", "::ffff:10.0.0.1"])(
    "treats %s as private", (ip) => expect(classifyAddress(ip)).toBe("private"));
  it("treats real addresses as public", () => {
    expect(classifyAddress("8.8.8.8")).toBe("public");
    expect(classifyAddress("2606:4700:4700::1111")).toBe("public");
  });
  it("blocks private names and encodings when hosted, metadata always", async () => {
    await expect(resolveTarget("localhost", false)).rejects.toMatchObject({ state: "blocked" });
    await expect(resolveTarget("2130706433", false)).rejects.toMatchObject({ code: "connection" });
    await expect(resolveTarget("0x7f.1", false)).rejects.toMatchObject({ code: "connection" });
    await expect(resolveTarget("169.254.169.254", true)).rejects.toMatchObject({ state: "blocked" });
    await expect(resolveTarget("localhost", true)).resolves.toMatch(/127\.0\.0\.1|::1/);
  });
});

it("hashes passwords and rejects unknown users the same way", async () => {
  const hash = await hashPassword("correct horse");
  expect(await verifyPassword("correct horse", hash)).toBe(true);
  expect(await verifyPassword("wrong horse", hash)).toBe(false);
  expect(await verifyPassword("decoy", undefined)).toBe(false);
});

it("limits bursts per subject", () => {
  for (let i = 0; i < 6; i++) rateLimit("export", "u1");
  expect(() => rateLimit("export", "u1")).toThrow(/Too many requests/);
  expect(() => rateLimit("export", "u2")).not.toThrow();
});

it("never puts a secret in the public shape", () => {
  const row = { id: "1", userId: "u", name: "n", engine: "postgres", host: "h", port: 1, database: "d", username: "u", authSource: null, secret: "SEALED", hasCa: false, sslMode: "require", color: 1, allowWrites: true, isSample: false, createdAt: new Date(), lastConnectedAt: null };
  const json = JSON.stringify(toDto(row));
  expect(json).not.toContain("SEALED");
  expect(json).not.toMatch(/password|secret|userId/);
});
