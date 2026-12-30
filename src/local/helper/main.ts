import { BRAND } from "@/shared/brand";
import { CODE_PATTERN, HELPER_NAME, HELPER_PORTS } from "@/shared/local";

declare const HELPER_VERSION: string;

const USAGE = `Lets the ${BRAND.name} web app open databases on this computer.

  ${HELPER_NAME} <code> --site <address>

  <code>           The code that the page shows you
  --site           The address of the page, such as https://usequery.example.com
  --allow-writes   Let the page change data, after you confirm each statement
  --network        Also open databases on other computers on your network
`;

function stop(message: string): never {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(1);
}

function readArguments(args: string[]) {
  const flags = new Set<string>();
  let code = "", site = "";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") { console.log(USAGE); process.exit(0); }
    else if (arg === "--site") site = args[++i] ?? "";
    else if (arg === "--allow-writes" || arg === "--network") flags.add(arg);
    else if (arg.startsWith("-") || code) stop(`I don't know what ${arg} means.`);
    else code = arg.toUpperCase();
  }
  if (!CODE_PATTERN.test(code)) stop(code ? "That code isn't complete. Copy the whole command from the page." : "The code is missing. Copy the whole command from the page.");
  let url: URL;
  try { url = new URL(site); } catch { return stop("--site needs the address of the page. Copy the whole command from the page."); }
  if (!/^https?:$/.test(url.protocol)) stop("--site needs an address that starts with http:// or https://.");
  return { code, site: url.origin, writes: flags.has("--allow-writes"), network: flags.has("--network") };
}

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 20 || (major === 20 && minor < 19)) {
  console.error(`The helper needs Node.js 20.19 or later, and this is ${process.versions.node}. Get a newer one from https://nodejs.org`);
  process.exit(1);
}
const { code, site, writes, network } = readArguments(process.argv.slice(2));
// Read once, when the adapters load. So this has to come before them.
process.env.USEQUERY_ALLOW_PRIVATE_NETWORKS = "true";
process.env.USEQUERY_ONLY_THIS_COMPUTER = String(!network);
const { createHelper } = await import("./server");

const helper = createHelper({ site, code, version: HELPER_VERSION, writes, onOpen: (what) => console.log(`  Opened the ${what}`) });

function listen([port, ...others]: number[]): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    helper.server.once("error", reject);
    // Only this address: other computers on the network can't connect to it.
    helper.server.listen(port, "127.0.0.1", () => { helper.server.removeListener("error", reject); resolve(port); });
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EADDRINUSE") throw error;
    if (!others.length) {
      console.error(`Ports ${HELPER_PORTS.join(", ")} are all in use. Is the helper already running in another window?`);
      process.exit(1);
    }
    return listen(others);
  });
}

await listen(HELPER_PORTS);
console.log(`
  The helper is running. Go back to ${site}

  Only that page can use it, and only with your code.
  ${writes ? "It may change data, after you confirm each statement." : "It only reads."} Passwords are kept in memory and forgotten when you stop it.
  Keep this window open. Press Ctrl+C to stop.
`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void helper.close().finally(() => process.exit(0)));
}
