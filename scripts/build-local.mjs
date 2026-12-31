// Builds the two programs that open databases outside of the app's server, and puts them in public/vendor/local:
//   copy-worker.js          a PostgreSQL that runs in the browser, for dropped backups
//   usequery-connect-*.tgz    the helper, as a package that npx can run straight from this address
// It also puts the programs that start the helper from other languages in public/vendor/starters.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { allowServerCode, buildHelper, downloads, root, version } from "./helper.mjs";

const out = path.join(root, "public", "vendor", "local");
const pglite = path.join(root, "node_modules", "@electric-sql", "pglite", "dist");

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
  const [hash] = await Promise.all([buildHelper(path.join(pack, "usequery-connect.mjs")), worker]);
  execFileSync("npm", ["pack", "--silent", "--pack-destination", out], { cwd: pack, stdio: ["ignore", "ignore", "inherit"], shell: process.platform === "win32" });
  const made = path.join(out, readdirSync(out).find((name) => name.endsWith(".tgz")));
  const name = `usequery-connect-${version}-${hash}.tgz`;
  renameSync(made, path.join(out, name));
  // Made by "pnpm build:downloads", which takes too long to run every time.
  const list = path.join(downloads, "downloads.json");
  const ready = existsSync(list) ? JSON.parse(readFileSync(list, "utf8")) : null;
  if (ready && ready.hash !== hash) console.warn('The downloads hold an older helper. Run "pnpm build:downloads" to renew them.');
  const files = ready?.files ?? [];
  writeFileSync(path.join(out, "helper.json"), JSON.stringify({ file: name, version, downloads: files }));
  // The same list for the starters. Not every language can read JSON without extra packages.
  const starters = path.join(root, "public", "vendor", "starters");
  rmSync(starters, { recursive: true, force: true });
  cpSync(path.join(root, "starters"), starters, { recursive: true });
  writeFileSync(path.join(starters, "files.txt"), files.map((f) => `${f.system} ${f.file} ${f.bytes}\n`).join(""));
} finally {
  rmSync(pack, { recursive: true, force: true });
}
