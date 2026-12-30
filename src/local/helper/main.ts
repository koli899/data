import { createInterface } from "node:readline/promises";
import { HELPER_NAME, HELPER_PORTS } from "@/shared/local";
import { readArguments, readLine, USAGE, type HelperArguments } from "./arguments";

declare const HELPER_VERSION: string;

const given = process.argv.slice(2);
/** Opened with a double click. The window closes together with the program, and takes every message with it. */
const alone = !given.length && process.stdin.isTTY;

async function stop(message: string): Promise<never> {
  console.error(`\n${message}\n`);
  if (alone) await ask("Press Enter to close this window.");
  process.exit(1);
}

async function ask(question: string): Promise<string> {
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  let waiting = true;
  // Ctrl+C, or nothing more to read.
  lines.once("close", () => { if (waiting) process.exit(1); });
  const answer = await lines.question(question);
  waiting = false;
  lines.close();
  return answer;
}

async function askForLine(): Promise<HelperArguments> {
  console.log(`\n  ${HELPER_NAME} lets a page in your browser open databases on this computer.\n`);
  for (;;) {
    const line = await ask("  Paste the line that the page shows, then press Enter:\n  > ");
    if (!line.trim()) continue;
    try { return readLine(line); } catch (error) { console.log(`\n  ${(error as Error).message}\n`); }
  }
}

if (given.includes("--help") || given.includes("-h")) {
  console.log(USAGE);
  process.exit(0);
}
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 20 || (major === 20 && minor < 19)) await stop(`The helper needs Node.js 20.19 or later, and this is ${process.versions.node}. Get a newer one from https://nodejs.org`);

let options: HelperArguments;
try {
  options = alone ? await askForLine() : readArguments(given);
} catch (error) {
  console.error(`${(error as Error).message}\n\n${USAGE}`);
  process.exit(1);
}
const { code, site, writes, network } = options;
// Read once, when the adapters load. So this has to come before them.
process.env.USEQUERY_ALLOW_PRIVATE_NETWORKS = "true";
process.env.USEQUERY_ONLY_THIS_COMPUTER = String(!network);
const { createHelper } = await import("./server");

const helper = createHelper({ site, code, version: HELPER_VERSION, writes, onOpen: (what) => console.log(`  Opened the ${what}`) });

async function listen(): Promise<void> {
  for (const port of HELPER_PORTS) {
    const problem = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      helper.server.once("error", resolve);
      // Only this address: other computers on the network can't connect to it.
      helper.server.listen(port, "127.0.0.1", () => { helper.server.removeListener("error", resolve); resolve(null); });
    });
    if (!problem) return;
    // Windows keeps some ports for itself, and says EACCES for those.
    if (problem.code !== "EADDRINUSE" && problem.code !== "EACCES") return stop(problem.message);
  }
  return stop(`Ports ${HELPER_PORTS.join(", ")} are all in use. Is the helper already running in another window?`);
}

await listen();
console.log(`
  The helper is running. Go back to ${site}

  Only that page can use it, and only with your code.
  ${writes ? "It may change data, after you confirm each statement." : "It only reads."} Passwords are kept in memory and forgotten when you stop it.
  Keep this window open. Press Ctrl+C to stop.
`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void helper.close().finally(() => process.exit(0)));
}
