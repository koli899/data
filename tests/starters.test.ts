import { execFile, execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The starters do the same in every language, so they all pass the same tests. Only the languages that are installed
 * take part. With TEST_STARTERS=docker every one of them runs, each in a container.
 */
const LANGUAGES = [
  { name: "python", tool: "python3", image: "python:3.12-slim", start: ["python3", "/s/usequery-connect.py"] },
  { name: "ruby", tool: "ruby", image: "ruby:3.4-slim", start: ["ruby", "/s/usequery-connect.rb"] },
  // The way the page starts it, where PHP sees no file.
  { name: "php", tool: "php", image: "php:8.4-cli", start: ["php", "-r", "eval('?>' . file_get_contents('/s/usequery-connect.php'));", "--"] },
  { name: "java", tool: "javac", image: "eclipse-temurin:21-jdk", start: ["java", "/s/usequery-connect.java"] },
  { name: "go", tool: "go", image: "golang:1.25", build: ["go", "build", "-o", "/w/go", "/s/usequery-connect.go"], start: ["/w/go"] },
  { name: "rust", tool: "rustc", image: "rust:1", build: ["rustc", "-o", "/w/rust", "/s/usequery-connect.rs"], start: ["/w/rust"] },
  { name: "csharp", tool: "dotnet", image: "mcr.microsoft.com/dotnet/sdk:10.0", start: ["dotnet", "run", "/s/usequery-connect.cs", "--"] },
];
const docker = process.env.TEST_STARTERS === "docker";
const installed = (tool: string) => docker || !spawnSync(tool, ["--version"]).error;
const supported = process.platform === "linux" && ["x64", "arm64"].includes(process.arch);

const HELPER = '#!/bin/sh\nfor arg; do echo "got [$arg]"; done\nexit 7\n';
const SYSTEM = `linux-${process.arch}`, FILE = "usequery-connect-0.0.0-test.sh";
const starters = path.join(import.meta.dirname, "..", "starters");

describe.skipIf(!supported)("starting the helper from another language", () => {
  let server: Server, site: string, work: string, list: string, asked: string[];
  beforeAll(async () => {
    work = mkdtempSync(path.join(tmpdir(), "starters-"));
    server = createServer((request, response) => {
      asked.push(`${request.url} ${request.headers["user-agent"]}`);
      if (request.url === "/vendor/starters/files.txt") response.end(list);
      else if (request.url === `/vendor/downloads/${FILE}`) response.end(HELPER);
      else response.writeHead(404).end();
    }).listen(0, "127.0.0.1");
    await new Promise((done) => server.once("listening", done));
    site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
    rmSync(work, { recursive: true, force: true });
  });

  describe.each(LANGUAGES.filter((l) => installed(l.tool)))("$name", ({ name, image, build, start }) => {
    const container = `usequery-starter-${name}`;
    const here = (words: string[]) => (docker ? words : words.map((w) => w.replaceAll("/s/", `${starters}/`).replaceAll("/w/", `${work}/`)));
    const run = (cache: string, args: string[]) => new Promise<{ code: number; out: string }>((done) => {
      const [command, ...rest] = docker ? ["docker", "exec", "-e", `XDG_CACHE_HOME=/w/${cache}`, container, ...start, ...args] : [...here(start), ...args];
      execFile(command, rest, { env: { ...process.env, XDG_CACHE_HOME: path.join(work, cache) } }, (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, out: stdout + stderr }));
    });
    const kept = (cache: string) => readdirSync(path.join(work, cache, "usequery-connect", "files")).sort();

    beforeAll(() => {
      if (docker) execFileSync("docker", ["run", "-d", "--rm", "--name", container, "--network", "host", "--user", `${process.getuid!()}:${process.getgid!()}`, "-e", "HOME=/tmp", "-v", `${starters}:/s:ro`, "-v", `${work}:/w`, "--entrypoint", "sleep", image, "600"]);
      if (build) execFileSync(...(docker ? (["docker", ["exec", container, ...build]] as const) : ([build[0], here(build.slice(1))] as const)));
    }, 300_000);
    afterAll(() => { if (docker) execFileSync("docker", ["kill", container]); });

    it("gets the helper once, runs it with everything it was given, and passes on how it ended", async () => {
      const cache = `${name} one`, folder = path.join(work, cache, "usequery-connect", "files");
      mkdirSync(folder, { recursive: true });
      for (const file of ["usequery-connect-0.0.0-older.sh", "1.part"]) writeFileSync(path.join(folder, file), "");
      list = `windows-x64 other.exe 5\n${SYSTEM} ${FILE} ${HELPER.length}\n`;
      asked = [];
      const args = ["ABCD-EFGH-JKMN-PQRS", "--site", site, "--allow-writes", "two words"];
      const first = await run(cache, args);
      expect(first).toEqual({ code: 7, out: expect.stringContaining(args.map((a) => `got [${a}]\n`).join("")) });
      expect(first.out).toContain("Getting the helper (0 MB)");
      // What another start is still writing stays.
      expect(kept(cache)).toEqual(["1.part", FILE]);
      expect(asked).toEqual(["/vendor/starters/files.txt usequery-connect", `/vendor/downloads/${FILE} usequery-connect`]);

      asked = [];
      const second = await run(cache, args);
      expect(second.code).toBe(7);
      expect(second.out).not.toContain("Getting");
      expect(asked).toHaveLength(1);
    });

    it("runs nothing when something is wrong, and leaves nothing behind", async () => {
      const cache = `${name} two`;
      const refused = async (wanted: string, args: string[]) => {
        const { code, out } = await run(cache, args);
        expect(out).toContain(wanted);
        expect(out).not.toContain("got [");
        expect(code).toBe(1);
      };
      await refused("--site needs the address", ["ABCD-EFGH-JKMN-PQRS"]);
      await refused("--site needs the address", ["ABCD-EFGH-JKMN-PQRS", "--site"]);
      list = "windows-x64 other.exe 5\n";
      await refused(`no helper for this computer (${SYSTEM})`, ["CODE", "--site", site]);
      list = `${SYSTEM} ${FILE} ${HELPER.length + 1}\n`;
      await refused("The download was cut off", ["CODE", "--site", site]);
      list = `${SYSTEM} missing.sh 10\n`;
      await refused("Couldn't get the helper from", ["CODE", "--site", site]);
      await refused("Couldn't get the helper from", ["CODE", "--site", "http://127.0.0.1:1"]);
      expect(kept(cache)).toEqual([]);
    }, 60_000);
  });
});
