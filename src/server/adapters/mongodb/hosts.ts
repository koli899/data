import "server-only";
import { resolveSrv, resolveTxt } from "node:dns/promises";
import net from "node:net";
import tls from "node:tls";
import { splitHosts } from "@/shared/connection";
import { ConnectionError } from "../../http/errors";
import type { ConnectionSecrets } from "../types";

export type Seed = { host: string; port: number };
export type Seeds = { list: Seed[]; /** The address stands for a DNS record that names the servers, as Atlas uses. */ srv: boolean; authSource: string | null; loadBalanced: boolean };

const MAX_SEEDS = 12;
const parent = (host: string) => host.toLowerCase().replace(/\.$/, "").split(".").slice(1).join(".");

/** The servers to try. They only ever come from the address someone typed, never from what a server says about its neighbours. */
export async function findSeeds({ host, port }: Pick<ConnectionSecrets, "host" | "port">): Promise<Seeds> {
  if (port !== 0) {
    const list = splitHosts(host, port);
    if (!list) throw new ConnectionError("host_not_found", "Write the host as a name or an IP address. Separate several with commas.");
    return { list: list.slice(0, MAX_SEEDS), srv: false, authSource: null, loadBalanced: false };
  }
  if (net.isIP(host) || !/^[\w-]+(\.[\w-]+){2,}\.?$/.test(host)) {
    throw new ConnectionError("host_not_found", "A mongodb+srv address is a DNS name with at least three parts, such as cluster0.abcde.mongodb.net. For any other server, enter a port.");
  }
  const records = await resolveSrv(`_mongodb._tcp.${host}`).catch(() => []);
  if (!records.length) throw new ConnectionError("host_not_found", `DNS has no MongoDB servers listed for ${host}. Check the spelling. A cluster that was paused or deleted also disappears from DNS.`);
  // Without this check, whoever controls the DNS record could point the password at somebody else's server.
  if (records.some((r) => !r.name.toLowerCase().replace(/\.$/, "").endsWith(`.${parent(host)}`))) throw new ConnectionError("blocked", "The DNS record for this address names servers in a different domain, so the app won't connect to them.");
  const text = await resolveTxt(host).catch(() => []);
  const given = new URLSearchParams(text[0]?.join("") ?? "");
  return { list: records.slice(0, MAX_SEEDS).map((r) => ({ host: r.name.replace(/\.$/, ""), port: r.port })), srv: true, authSource: given.get("authSource"), loadBalanced: given.get("loadBalanced") === "true" };
}

export type TlsSettings = { rejectUnauthorized: boolean; ca?: string };

/**
 * Opens and closes one connection, to learn quickly what's wrong with an address. The driver would
 * keep trying for as long as it's allowed to, and then only say that no server was available.
 */
export function knock(seed: Seed, address: string, timeoutMs: number, secure: TlsSettings | null): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: address, port: seed.port });
    let current: net.Socket = socket;
    const finish = (error?: Error) => {
      clearTimeout(timer);
      current.removeAllListeners();
      current.on("error", () => {});
      current.destroy();
      socket.destroy();
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => finish(Object.assign(new Error("timed out"), { code: "ETIMEDOUT" })), timeoutMs);
    socket.once("error", finish);
    socket.once("connect", () => {
      if (!secure) return finish();
      socket.removeAllListeners("error");
      current = tls.connect({ socket, ...(net.isIP(seed.host) ? {} : { servername: seed.host }), ...(net.isIP(seed.host) ? { host: seed.host } : {}), ...secure });
      current.once("error", finish);
      current.once("secureConnect", () => finish());
      current.once("close", () => finish(Object.assign(new Error("closed"), { code: "ECONNRESET" })));
    });
  });
}
