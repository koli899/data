// Builds the helper for people who don't have Node.js: one file for each system, with Node.js inside.
//   windows   an .exe that Node.js itself puts together. Opened with a double click, it asks for the line from the page
//   mac, linux   a shell script with a packed folder behind it. The Node.js in there is exactly the one from nodejs.org, so
//             its signature stays valid. A Mac with an Apple chip refuses to start a program that was changed after signing
// The files are large and Node.js has to be downloaded first, so this is not a part of "pnpm build".
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { gunzipSync, gzip } from "node:zlib";
import { buildHelper, downloads, root, version } from "./helper.mjs";

// To move to a newer Node.js, take its checksums from https://nodejs.org/dist/<version>/SHASUMS256.txt
// Node.js 26 needs libatomic on Linux, which small systems don't have. So the scripts carry 24.
const INSIDE = "v24.24.0";
const SYSTEMS = [
  { id: "mac-arm64", from: "darwin-arm64", sha256: "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14", runs: "Darwin arm64", label: "Macs with an Apple chip" },
  { id: "mac-x64", from: "darwin-x64", sha256: "584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272", runs: "Darwin x86_64", label: "Macs with an Intel chip" },
  { id: "linux-x64", from: "linux-x64", sha256: "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937", runs: "Linux x86_64", label: "Linux on an Intel or AMD processor" },
  { id: "linux-arm64", from: "linux-arm64", sha256: "b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8", runs: "Linux aarch64", label: "Linux on an ARM processor" },
];
// The .exe has to be put together by the same version that's in it, and only newer ones can do that.
const SINGLE = "v26.15.1";
const WINDOWS = { from: "win-x64/node.exe", sha256: "b1ace379282a421fdd144e7b4b6870bec23daba268f8919e3405b307d7c5500e" };
/** The same version for the computer that this runs on. */
const BUILDERS = {
  "win32-x64": WINDOWS,
  "darwin-arm64": { from: `node-${SINGLE}-darwin-arm64.tar.gz`, sha256: "61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515" },
  "darwin-x64": { from: `node-${SINGLE}-darwin-x64.tar.gz`, sha256: "e03baed9ebdf74d98987bff133984d3546458ace517fe6669c6e995ff0c61a32" },
  "linux-x64": { from: `node-${SINGLE}-linux-x64.tar.gz`, sha256: "1866b4e5a0116e006cdffd40c32980429760613406df18fa5e8900efd0a662cd" },
  "linux-arm64": { from: `node-${SINGLE}-linux-arm64.tar.gz`, sha256: "445cbe20f8dd106dabd470c81bcb0f7758684dac81dc2b68dffcb8af6de927b5" },
};
const cache = path.join(root, "node_modules", ".cache", "helper-node");

/** A file from nodejs.org that is what it should be, or nothing at all. */
async function official(version, { from, sha256 }) {
  const file = path.join(cache, version, from);
  const right = (bytes) => createHash("sha256").update(bytes).digest("hex") === sha256;
  if (existsSync(file)) {
    const bytes = readFileSync(file);
    if (right(bytes)) return bytes;
  }
  const response = await fetch(`https://nodejs.org/dist/${version}/${from}`);
  if (!response.ok) throw new Error(`nodejs.org answered ${response.status} for ${from}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!right(bytes)) throw new Error(`${from} isn't the file that nodejs.org published. Nothing was built from it.`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.part`, bytes);
  renameSync(`${file}.part`, file);
  return bytes;
}

const BLOCK = 512, round = (size) => Math.ceil(size / BLOCK) * BLOCK;
/** The files in a tar archive whose names end with one of these. */
function unpack(tar, endings) {
  const found = {};
  for (let at = 0; tar[at]; ) {
    const field = (from, length) => tar.toString("latin1", at + from, at + from + length).split("\0")[0];
    const name = field(0, 100), size = parseInt(field(124, 12), 8);
    const ending = endings.find((e) => name.endsWith(e) && name.split("/").length === e.split("/").length);
    if (ending) found[ending] = tar.subarray(at + BLOCK, at + BLOCK + size);
    at += BLOCK + round(size);
  }
  for (const ending of endings) if (!found[ending]) throw new Error(`There is no ${ending} in what nodejs.org published.`);
  return found;
}
/** Written here rather than by tar, which would record who built it and when. */
function pack(files) {
  const parts = [];
  for (const [name, bytes, mode] of files) {
    const head = Buffer.alloc(BLOCK);
    const put = (at, text) => head.write(text, at, "latin1");
    const octal = (n, length) => n.toString(8).padStart(length - 1, "0");
    put(0, name); put(100, octal(mode, 8)); put(108, octal(0, 8)); put(116, octal(0, 8)); put(124, octal(bytes.length, 12)); put(136, octal(0, 12));
    put(148, " ".repeat(8)); put(156, "0"); put(257, "ustar\x0000");
    put(148, `${octal(head.reduce((sum, byte) => sum + byte, 0), 7)}\0 `);
    parts.push(head, bytes, Buffer.alloc(round(bytes.length) - bytes.length));
  }
  return Buffer.concat([...parts, Buffer.alloc(BLOCK * 2)]);
}

/** Runs in any shell. `skip` is where the packed folder starts. */
const script = ({ runs, label }, folder, skip) => `#!/bin/sh
# Lets a page in your browser open databases on this computer. Start it with the line that the page shows:
#   sh this-file <code> --site <address>
# Behind this script is a packed folder with Node.js and the helper. The first time, it's unpacked into your cache folder.
fail() { echo "$1" >&2; exit 1; }
system=$(uname -s) machine=$(uname -m)
# A terminal that runs through Rosetta says Intel on every Mac.
[ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ] && machine=arm64
case "$system $machine" in
  "${runs}"${runs === "Linux aarch64" ? ' | "Linux arm64"' : ""}) ;;
  *) fail "This file is for ${label}. Go back to the page and choose the one for this computer." ;;
esac
base="\${XDG_CACHE_HOME:-$HOME/.cache}/usequery-connect"
dir="$base/${folder}"
ready() { [ -x "$dir/node" ] && [ -f "$dir/usequery-connect.mjs" ]; }
if ! ready; then
  echo "Unpacking the helper. This happens only the first time."
  # Something may have cleaned up a part of it.
  [ -d "$dir" ] && rm -rf "$dir"
  mkdir -p "$base" && new=$(mktemp -d "$base/new.XXXXXX") || fail "The helper needs to write to $base, but can't."
  trap 'rm -rf "$new"' EXIT
  trap 'exit 1' INT TERM HUP
  tail -c +${skip} "$0" | tar -xzof - -C "$new" || fail "This file is incomplete, or the disk is full. Download it again."
  # Older versions are of no use any more. A folder that starts with "new" may be another start that is still unpacking.
  for old in "$base"/*; do
    case "$old" in "$dir" | "$base"/new.*) continue ;; esac
    [ -f "$old/usequery-connect.mjs" ] && rm -rf "$old"
  done
  # If it was started twice, the other one may be first. When both move at once, the second folder lands inside the first.
  ready || mv "$new" "$dir" || fail "The helper needs to write to $base, but can't."
  rm -rf "$new" "$dir/\${new##*/}"
  trap - EXIT INT TERM HUP
fi
"$dir/node" --version >/dev/null || fail "The Node.js in this file doesn't run on this system. Install Node.js in another way, then use the command for people who have it."
exec "$dir/node" "$dir/usequery-connect.mjs" "$@"
`;

const work = mkdtempSync(path.join(tmpdir(), "usequery-downloads-"));
try {
  const main = path.join(work, "usequery-connect.mjs");
  const hash = await buildHelper(main);
  const helper = readFileSync(main);
  // Browsers keep these files for good, so anything that changes one has to change its name.
  const stamp = createHash("sha256").update(helper).update(readFileSync(import.meta.filename)).digest("hex").slice(0, 8);
  const builderFor = BUILDERS[`${process.platform}-${process.arch}`];
  if (!builderFor) throw new Error(`This can't run on ${process.platform}-${process.arch}. Use Linux, a Mac or Windows.`);
  console.log("Getting Node.js for each system. The first time takes a while.");
  const [windows, builderFile, ...sources] = await Promise.all([official(SINGLE, WINDOWS), official(SINGLE, builderFor), ...SYSTEMS.map((s) => official(INSIDE, { ...s, from: `node-${INSIDE}-${s.from}.tar.gz` }))]);
  const open = (archive) => unpack(gunzipSync(archive), ["/bin/node", "/LICENSE"]);

  rmSync(downloads, { recursive: true, force: true });
  mkdirSync(downloads, { recursive: true });
  const files = [];
  const done = (id, ending, write) => {
    const file = `usequery-connect-${version}-${id}-${stamp}.${ending}`;
    write(path.join(downloads, file));
    files.push({ system: id, file, bytes: statSync(path.join(downloads, file)).size });
  };

  const builder = path.join(work, process.platform === "win32" ? "node.exe" : "node");
  const single = builderFor === WINDOWS ? null : open(builderFile);
  writeFileSync(builder, single ? single["/bin/node"] : windows);
  chmodSync(builder, 0o755);
  writeFileSync(path.join(work, "windows.exe"), windows);
  writeFileSync(path.join(work, "sea.json"), JSON.stringify({
    main, mainFormat: "module", executable: path.join(work, "windows.exe"), output: path.join(work, "helper.exe"),
    disableExperimentalSEAWarning: true, useCodeCache: false, useSnapshot: false, execArgvExtension: "none",
  }));
  execFileSync(builder, ["--build-sea", path.join(work, "sea.json")], { stdio: ["ignore", "ignore", "inherit"] });
  done("windows-x64", "exe", (to) => writeFileSync(to, readFileSync(path.join(work, "helper.exe"))));

  await Promise.all(SYSTEMS.map(async (system, i) => {
    const node = open(sources[i]);
    const packed = await promisify(gzip)(pack([["node", node["/bin/node"], 0o755], ["usequery-connect.mjs", helper, 0o644], ["LICENSE-nodejs.txt", node["/LICENSE"], 0o644]]));
    // The script says how long it is, which changes how long it is. Ten digits are always ten digits.
    const skip = Buffer.byteLength(script(system, stamp, "0".repeat(10))) + 1;
    const head = script(system, stamp, String(skip).padEnd(10));
    done(system.id, "sh", (to) => writeFileSync(to, Buffer.concat([Buffer.from(head), packed])));
  }));
  // The .exe can't carry a folder with it, and the licence asks for its text to come along.
  writeFileSync(path.join(downloads, "LICENSE-nodejs.txt"), (single ?? open(sources[0]))["/LICENSE"]);
  writeFileSync(path.join(downloads, "downloads.json"), JSON.stringify({ hash, files }));
  for (const { file, bytes } of files) console.log(`  ${String(Math.round(bytes / 1e6)).padStart(4)} MB  ${file}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
