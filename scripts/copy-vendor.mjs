// Serves the SQL editor and the layout worker from our own origin instead of a CDN.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const vendor = path.join(root, "public", "vendor");
const version = (name) => JSON.parse(readFileSync(path.join(root, "node_modules", name, "package.json"), "utf8")).version;
const wanted = `monaco-editor@${version("monaco-editor")} elkjs@${version("elkjs")}`;
const stamp = path.join(vendor, ".version");

if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== wanted) {
  // Only what this script made. The other folders in there have scripts of their own.
  rmSync(path.join(vendor, "vs"), { recursive: true, force: true });
  mkdirSync(vendor, { recursive: true });
  cpSync(path.join(root, "node_modules", "monaco-editor", "min", "vs"), path.join(vendor, "vs"), { recursive: true, dereference: true });
  cpSync(path.join(root, "node_modules", "elkjs", "lib", "elk-worker.min.js"), path.join(vendor, "elk-worker.min.js"), { dereference: true });
  writeFileSync(stamp, wanted);
}
