import { BRAND } from "@/shared/brand";
import { CODE_PATTERN, HELPER_NAME } from "@/shared/local";

export type HelperArguments = { code: string; site: string; writes: boolean; network: boolean };

export const USAGE = `Lets the ${BRAND.name} web app open databases on this computer.

  ${HELPER_NAME} <code> --site <address>

  <code>           The code that the page shows you
  --site           The address of the page, such as https://usequery.example.com
  --allow-writes   Let the page change data, after you confirm each statement
  --network        Also open databases on other computers on your network
`;

/** Throws an error with a message for whoever typed them. */
export function readArguments(args: string[]): HelperArguments {
  const flags = new Set<string>();
  let code = "", site = "";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--site") site = args[++i] ?? "";
    else if (arg === "--allow-writes" || arg === "--network") flags.add(arg);
    else if (arg.startsWith("-") || code) throw new Error(`I don't know what ${arg} means.`);
    else code = arg.toUpperCase();
  }
  if (!CODE_PATTERN.test(code)) throw new Error(code ? "That code isn't complete. Copy the whole line from the page." : "The code is missing. Copy the whole line from the page.");
  if (!URL.canParse(site)) throw new Error("--site needs the address of the page. Copy the whole line from the page.");
  const { protocol, origin } = new URL(site);
  if (!/^https?:$/.test(protocol)) throw new Error("--site needs an address that starts with http:// or https://.");
  return { code, site: origin, writes: flags.has("--allow-writes"), network: flags.has("--network") };
}

/** For a line that was pasted. It may be the whole command, so whatever starts the program is skipped. */
export function readLine(line: string): HelperArguments {
  const words = line.trim().split(/\s+/).filter(Boolean);
  return readArguments(words.slice(Math.max(0, words.findIndex((w) => w.startsWith("--") || CODE_PATTERN.test(w.toUpperCase())))));
}
