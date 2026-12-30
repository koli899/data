// Builds the helper into one file with everything in it. npx and the downloads both run this file.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";

export const root = path.join(import.meta.dirname, "..");
export const downloads = path.join(root, "public", "vendor", "downloads");
export const { version } = JSON.parse(readFileSync(path.join(root, "helper", "package.json"), "utf8"));

// These files are marked as server code so that they never end up in a page. Here that's fine.
export const allowServerCode = { name: "allow-server-code", setup: (b) => {
  b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "nothing" }));
  b.onLoad({ filter: /.*/, namespace: "nothing" }, () => ({ contents: "" }));
} };

// Optional parts of the drivers. They ask for them and carry on without. If the helper looked for them while it runs,
// it would load whatever has such a name next to a downloaded file.
const withoutOptional = { name: "without-optional", setup: (b) => {
  b.onResolve({ filter: /^(pg-native|kerberos|@mongodb-js\/zstd|@aws-sdk\/credential-providers|gcp-metadata|snappy|socks|aws4|mongodb-client-encryption|cardinal)$/ }, ({ path: name }) => ({ path: name, namespace: "absent" }));
  b.onLoad({ filter: /.*/, namespace: "absent" }, ({ path: name }) => ({ contents: `throw Object.assign(new Error("Cannot find module '${name}'"), { code: "MODULE_NOT_FOUND" });` }));
} };

/** Returns a short hash of the result, which goes into file names: npx and browsers remember a file by its address. */
export async function buildHelper(outfile) {
  await build({
    entryPoints: ["src/local/helper/main.ts"], outfile, absWorkingDir: root, bundle: true, format: "esm", minify: true, platform: "node", target: "node20",
    logLevel: "warning", legalComments: "none", plugins: [allowServerCode, withoutOptional], define: { HELPER_VERSION: JSON.stringify(version) },
    banner: { js: '#!/usr/bin/env node\nimport { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  });
  return createHash("sha256").update(readFileSync(outfile)).digest("hex").slice(0, 8);
}
