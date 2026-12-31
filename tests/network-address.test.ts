import { networkInterfaces } from "node:os";
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "@/lib/clipboard";
import { uuid } from "@/shared/id";
import nextConfig from "../next.config";

afterEach(() => vi.unstubAllGlobals());

/** On http://192.168.x.x the browser hides `crypto.randomUUID` and `navigator.clipboard`. */
describe("a page opened at a network address", () => {
  it("may load the dev server's scripts from this computer's addresses, and from no wildcard", () => {
    const own = Object.values(networkInterfaces()).flatMap((list) => list ?? []).filter((a) => a.family === "IPv4").map((a) => a.address);
    expect(nextConfig.allowedDevOrigins).toEqual(own);
    expect(nextConfig.allowedDevOrigins!.every((address) => /^\d+(\.\d+){3}$/.test(address))).toBe(true);
  });

  it("still makes proper, different ids", () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const ids = Array.from({ length: 500 }, uuid);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(ids).size).toBe(500);
  });

  it("copies through the browser's copy command, and never claims a copy that failed", async () => {
    const page = new EventTarget() as EventTarget & { execCommand: () => boolean };
    const setData = vi.fn();
    page.execCommand = () => page.dispatchEvent(Object.assign(new Event("copy", { cancelable: true }), { clipboardData: { setData } }));
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("document", page);
    await copyText("order 42");
    expect(setData).toHaveBeenCalledExactlyOnceWith("text/plain", "order 42");
    page.execCommand = () => false;
    await expect(copyText("order 43")).rejects.toThrow("blocked");
  });
});
