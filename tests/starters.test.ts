import { execFile, execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STARTERS, starterCommand, type StarterId } from "@/features/connections/starters";

/**
 * Runs the command that the page shows, for every language. They all do the same, so they all pass the same tests.
 * Only the languages that are installed take part. With TEST_STARTERS=docker all of them do, each in a container.
 */
const TOOLS: Record<StarterId, { tool: string; image: string }> = {
  python: { tool: "python3", image: "python:3.12-slim" }, java: { tool: "javac", image: "eclipse-temurin:21-jdk" }, csharp: { tool: "dotnet", image: "mcr.microsoft.com/dotnet/sdk:10.0" },
  go: { tool: "go", image: "golang:1.25" }, rust: { tool: "rustc", image: "rust:1" }, php: { tool: "php", image: "php:8.4-cli" }, ruby: { tool: "ruby", image: "ruby:3.4-slim" },
};
const docker = process.env.TEST_STARTERS === "docker";
const installed = (tool: string) => docker || !spawnSync(tool, ["--version"]).error;
const supported = process.platform === "linux" && ["x64", "arm64"].includes(process.arch);

const HELPER = '#!/bin/sh\nfor arg; do echo "got [$arg]"; done\nexit 7\n';
const SYSTEM = `linux-${process.arch}`, FILE = "usequery-connect-0.0.0-test.sh";
const starters = path.join(import.meta.dirname, "..", "starters");
const CODE = "ABCD-EFGH-JKMN-PQRS";

describe.skipIf(!supported)("starting the helper from another language", () => {
  let server: Server, site: string, work: string, list: string, asked: string[];
  beforeAll(async () => {
    work = mkdtempSync(path.join(tmpdir(), "starters-"));
    server = createServer((request, response) => {
      const program = /^\/vendor\/starters\/(usequery-connect\.[a-z]+)$/.exec(request.url!)?.[1];
      if (program) return void response.end(readFileSync(path.join(starters, program)));
      asked.push(`${request.url} ${request.headers["user-agent"]}`);
      if (request.url === "/vendor/starters/files.txt") response.end(list);
      else if (request.url === `/vendor/downloads/${FILE}`) response.end(HELPER);
      else response.writeHead(404).end();
    }).listen(0, "127.0.0.1");
    // Next.js hangs up on anyone who asks for a newer kind of HTTP. Java does that by itself.
    server.on("upgrade", (_request, socket) => socket.destroy());
    await new Promise((done) => server.once("listening", done));
    site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
    rmSync(work, { recursive: true, force: true });
  });

  describe.each(STARTERS.filter(({ id }) => installed(TOOLS[id].tool)))("$label", ({ id }) => {
    const container = `usequery-starter-${id}`;
    const run = (cache: string, line: string) => new Promise<{ code: number; out: string }>((done) => {
      const command = starterCommand(id, "linux", site, line);
      const [program, args] = docker ? ["docker", ["exec", "-e", `XDG_CACHE_HOME=/w/${cache}`, container, "sh", "-c", command]] : ["sh", ["-c", command]];
      execFile(program, args, { env: { ...process.env, HOME: path.join(work, id), XDG_CACHE_HOME: path.join(work, cache) } }, (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, out: stdout + stderr }));
    });
    const kept = (cache: string) => readdirSync(path.join(work, cache, "usequery-connect", "files")).sort();

    beforeAll(() => {
      mkdirSync(path.join(work, id));
      if (docker) execFileSync("docker", ["run", "-d", "--rm", "--name", container, "--network", "host", "--user", `${process.getuid!()}:${process.getgid!()}`, "-e", `HOME=/w/${id}`, "-v", `${work}:/w`, "--entrypoint", "sleep", TOOLS[id].image, "600"]);
    });
    afterAll(() => { if (docker) execFileSync("docker", ["kill", container]); });

    it("gets the helper once, runs it with everything it was given, and passes on how it ended", async () => {
      const cache = `${id} one`, folder = path.join(work, cache, "usequery-connect", "files");
      mkdirSync(folder, { recursive: true });
      for (const file of ["usequery-connect-0.0.0-older.sh", "1.part"]) writeFileSync(path.join(folder, file), "");
      list = `windows-x64 other.exe 5\n${SYSTEM} ${FILE} ${HELPER.length}\n`;
      asked = [];
      const line = `${CODE} --site ${site} --allow-writes 'two words'`;
      // "go run" has an exit code of its own, and prints the other one.
      const code = id === "go" ? 1 : 7;
      const first = await run(cache, line);
      expect(first).toEqual({ code, out: expect.stringContaining([CODE, "--site", site, "--allow-writes", "two words"].map((a) => `got [${a}]\n`).join("")) });
      expect(first.out).toContain("Getting the helper (0 MB)");
      // What another start is still writing stays.
      expect(kept(cache)).toEqual(["1.part", FILE]);
      expect(asked).toEqual(["/vendor/starters/files.txt usequery-connect", `/vendor/downloads/${FILE} usequery-connect`]);

      asked = [];
      const second = await run(cache, line);
      expect(second.code).toBe(code);
      expect(second.out).not.toContain("Getting");
      expect(asked).toHaveLength(1);
    }, 120_000);

    it("runs nothing when something is wrong, and leaves nothing behind", async () => {
      const cache = `${id} two`;
      const refused = async (wanted: string, line: string) => {
        const { code, out } = await run(cache, line);
        expect(out).toContain(wanted);
        expect(out).not.toContain("got [");
        expect(code).toBe(1);
      };
      await refused("--site needs the address", CODE);
      await refused("--site needs the address", `${CODE} --site`);
      list = "windows-x64 other.exe 5\n";
      await refused(`no helper for this computer (${SYSTEM})`, `${CODE} --site ${site}`);
      list = `${SYSTEM} ${FILE} ${HELPER.length + 1}\n`;
      await refused("The download was cut off", `${CODE} --site ${site}`);
      list = `${SYSTEM} missing.sh 10\n`;
      await refused("Couldn't get the helper from", `${CODE} --site ${site}`);
      await refused("Couldn't get the helper from", `${CODE} --site http://127.0.0.1:1`);
      expect(kept(cache)).toEqual([]);
    }, 120_000);
  });
});
