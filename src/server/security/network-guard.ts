import "server-only";
import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";
import { ConnectionError } from "../http/errors";
import { env } from "../env";

type Verdict = "public" | "private" | "forbidden";

const PRIVATE = new Set(["private", "loopback", "uniqueLocal", "carrierGradeNat"]);

/** Classifies an address. Anything not clearly public or private is forbidden. */
export function classifyAddress(address: string): Verdict {
  if (!ipaddr.isValid(address)) return "forbidden";
  let ip = ipaddr.parse(address);
  if (ip.kind() === "ipv6" && (ip as ipaddr.IPv6).isIPv4MappedAddress()) ip = (ip as ipaddr.IPv6).toIPv4Address();
  // AWS serves instance metadata on this unique-local address.
  if (ip.toNormalizedString() === "fd00:ec2:0:0:0:0:0:254") return "forbidden";
  const range = ip.range();
  if (range === "unicast") return "public";
  // Link-local (169.254.169.254), multicast, unspecified, 6to4, NAT64, reserved...
  return PRIVATE.has(range) ? "private" : "forbidden";
}

/**
 * Resolves a host once, checks every address it maps to, and returns the address
 * to dial. Callers must connect to that address, not to the name: a second lookup
 * could return something else (DNS rebinding).
 */
export async function resolveTarget(host: string, allowPrivate = env.allowPrivateNetworks): Promise<string> {
  let addresses: string[];
  if (ipaddr.isValid(host)) {
    addresses = [ipaddr.parse(host).toString()];
  } else {
    try {
      addresses = (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
    } catch {
      throw new ConnectionError("host_not_found", `No DNS record was found for ${host}. Check the spelling of the host name.`);
    }
  }
  if (!addresses.length) throw new ConnectionError("host_not_found", `No DNS record was found for ${host}.`);
  for (const address of addresses) {
    const verdict = classifyAddress(address);
    if (verdict === "forbidden") {
      throw new ConnectionError("blocked", "This address is reserved and can never be used as a database host.");
    }
    if (env.onlyThisComputer && ipaddr.process(address).range() !== "loopback") {
      throw new ConnectionError("blocked", "The helper only opens databases on this computer. To reach others on your network, start it again with --network at the end of the command.");
    }
    if (verdict === "private" && !allowPrivate) {
      throw new ConnectionError("blocked", "This host is on a private network. Set USEQUERY_ALLOW_PRIVATE_NETWORKS=true on the server to allow it.");
    }
  }
  // Prefer IPv4: many container hosts have IPv6 DNS records but no IPv6 route.
  return addresses.find((a) => ipaddr.parse(a).kind() === "ipv4") ?? addresses[0];
}
