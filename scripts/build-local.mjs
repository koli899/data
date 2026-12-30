// Builds the two programs that open databases outside of the app's server, and puts them in public/vendor/local:
//   copy-worker.js          a PostgreSQL that runs in the browser, for dropped backups
//   usequery-connect-*.tgz    the helper, as a package that npx can run straight from this address
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";

const root = path.join(import.meta.dirname, "..");
const out = path.join(root, "public", "vendor", "local");
const pglite = path.join(root, "node_modules", "@electric-sql", "pglite", "dist");
const { version } = JSON.parse(readFileSync(path.join(root, "helper", "package.json"), "utf8"));

// These files are marked as server code so that they never end up in a page. Here that's fine.
const allowServerCode = { name: "allow-server-code", setup: (b) => {
  b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "nothing" }));
  b.onLoad({ filter: /.*/, namespace: "nothing" }, () => ({ contents: "" }));
} };
// PGlite can also run in Node, and imports parts of it that a browser doesn't have. It never calls them there.
const withoutNode = { name: "without-node", setup: (b) => {
  b.onResolve({ filter: /^(node:)?[a-z_]+(\/[a-z]+)?$/ }, ({ path: name }) => (builtinModules.includes(name.replace(/^node:/, "")) ? { path: name, namespace: "node" } : undefined));
  b.onLoad({ filter: /.*/, namespace: "node" }, () => ({ contents: "module.exports = {}" }));
} };
const shared = { bundle: true, format: "esm", minify: true, logLevel: "warning", absWorkingDir: root, plugins: [allowServerCode], legalComments: "none" };

rmSync(out, { recursive: true, force: true });
mkdirSync(path.join(out, "extensions"), { recursive: true });

const worker = build({ ...shared, entryPoints: ["src/local/copy-worker.ts"], outfile: path.join(out, "copy-worker.js"), platform: "browser", target: "es2022", plugins: [allowServerCode, withoutNode] });
for (const file of ["pglite.wasm", "pglite.data", "initdb.wasm"]) cpSync(path.join(pglite, file), path.join(out, file), { dereference: true });
const names = /EXTENSIONS = \[([^\]]*)\]/.exec(readFileSync(path.join(root, "src", "local", "backup.ts"), "utf8"))[1].match(/[\w-]+/g);
for (const name of names) cpSync(path.join(pglite, `${name}.tar.gz`), path.join(out, "extensions", `${name}.tar.gz`), { dereference: true });

// The helper: one file with everything in it, so that npx has nothing else to download.
const pack = mkdtempSync(path.join(tmpdir(), "usequery-helper-"));
try {
  cpSync(path.join(root, "helper"), pack, { recursive: true });
  const helper = build({
    ...shared, entryPoints: ["src/local/helper/main.ts"], outfile: path.join(pack, "usequery-connect.mjs"), platform: "node", target: "node20",
    define: { HELPER_VERSION: JSON.stringify(version) },
    // Optional parts of the drivers. They ask for them and carry on without.
    external: ["pg-native", "kerberos", "@mongodb-js/zstd", "@aws-sdk/credential-providers", "gcp-metadata", "snappy", "socks", "aws4", "mongodb-client-encryption", "cardinal"],
    banner: { js: '#!/usr/bin/env node\nimport { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  });
  await Promise.all([worker, helper]);
  execFileSync("npm", ["pack", "--silent", "--pack-destination", out], { cwd: pack, stdio: ["ignore", "ignore", "inherit"], shell: process.platform === "win32" });
  const made = path.join(out, readdirSync(out).find((name) => name.endsWith(".tgz")));
  // npx remembers a package by its address, so a new version needs a new one.
  const hash = createHash("sha256").update(readFileSync(path.join(pack, "usequery-connect.mjs"))).digest("hex").slice(0, 8);
  const name = `usequery-connect-${version}-${hash}.tgz`;
  renameSync(made, path.join(out, name));
  writeFileSync(path.join(out, "helper.json"), JSON.stringify({ file: name, version }));
} finally {
  rmSync(pack, { recursive: true, force: true });
}
