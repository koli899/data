import { timingSafeEqual } from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { z } from "zod";
import { connectionTest, missingFields, type ConnectionReport } from "@/shared/connection";
import { engineInfo } from "@/shared/engines";
import { CODE_HEADER, HELPER_NAME, HELPER_PROTOCOL, isLocalId, type HelperHello } from "@/shared/local";
import type { EngineId } from "@/shared/metadata";
import { createMongoAdapter } from "@/server/adapters/mongodb";
import { createMariadbAdapter, createMysqlAdapter } from "@/server/adapters/mysql";
import { createPostgresAdapter } from "@/server/adapters/postgres";
import type { AdapterFactory, ConnectionSecrets } from "@/server/adapters/types";
import { AppError, ConnectionError, errorResponse } from "@/server/http/errors";
import { LocalDatabase } from "../database";
import { findDatabases } from "./detect";

/** Engines that are reached over the network. A SQLite file needs a native driver, which would have to be installed. */
const FACTORIES: Partial<Record<EngineId, AdapterFactory>> = {
  postgres: createPostgresAdapter, mysql: createMysqlAdapter, mariadb: createMariadbAdapter, mongodb: createMongoAdapter,
};

export type HelperOptions = { /** The one website that may ask. */ site: string; code: string; version: string; writes: boolean; onOpen?: (what: string) => void };
type Open = { secrets: ConnectionSecrets; database: LocalDatabase; engine: EngineId; allowWrites: boolean };
type Settings = z.output<typeof connectionTest>;

const MAX_BODY = 1_000_000;

async function readJson(request: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    // Read to the end even then. Hanging up halfway would hide the answer.
    if ((size += part.length) <= MAX_BODY) parts.push(part);
  }
  if (size > MAX_BODY) throw new AppError("invalid", "The request is too large.");
  if (!size) return undefined;
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new AppError("invalid", "The request is not valid JSON.");
  }
}

const same = (given: unknown, wanted: string) => {
  const a = Buffer.from(String(given)), b = Buffer.from(wanted);
  return a.length === b.length && timingSafeEqual(a, b);
};

export function createHelper({ site, code, version, writes, onOpen }: HelperOptions) {
  /** Passwords live here and nowhere else. They're gone when the helper stops. */
  const open = new Map<string, Open>();

  const factoryFor = (engine: EngineId) => {
    const factory = FACTORIES[engine];
    if (!factory) throw new ConnectionError("unsupported", `The helper can't open ${engineInfo(engine).label} yet.`);
    return factory;
  };

  /** A password left out means the one from before, unless the address changed: it may belong to someone else's server now. */
  function secretsFrom(v: Settings, known: Open | undefined): ConnectionSecrets {
    let { password } = v;
    if (password === undefined) {
      const moved = known && (known.secrets.host !== v.host || known.secrets.port !== v.port);
      if (!known || moved) {
        throw new AppError("invalid", moved ? "Enter the password again to use it with a different host or port." : "Enter the password again. The helper forgets it when it stops.", { fields: { password: moved ? "Required when the host or port changes" : "The helper forgets it when it stops" } });
      }
      password = known.secrets.password;
    }
    return { host: v.host, port: v.port, database: v.database, username: v.username, authSource: v.authSource, password, sslMode: v.sslMode, sslCa: v.sslCa === undefined ? (known?.secrets.sslCa ?? null) : v.sslCa.trim() || null };
  }

  async function test(input: unknown): Promise<ConnectionReport> {
    const settings = connectionTest.parse(input);
    const database = new LocalDatabase(settings.engine, false, () => factoryFor(settings.engine)(secretsFrom(settings, open.get(settings.connectionId ?? ""))));
    try {
      return await database.probe();
    } catch (error) {
      if (!(error instanceof ConnectionError)) throw error;
      return { state: error.state, message: error.message, latencyMs: null, version: null, encrypted: null, canWrite: null };
    } finally {
      await database.close();
    }
  }

  async function keep(id: string, engine: EngineId, secrets: ConnectionSecrets, allowWrites: boolean) {
    if (!secrets.database) throw new AppError("invalid", "Enter a database name.", { fields: { database: "Enter a database name" } });
    const factory = factoryFor(engine);
    await open.get(id)?.database.close();
    open.set(id, { engine, secrets, allowWrites, database: new LocalDatabase(engine, allowWrites && writes, () => factory(secrets)) });
    onOpen?.(`${engineInfo(engine).label} database ${secrets.database}`);
    return { ok: true };
  }

  async function route(request: IncomingMessage, url: URL, signal: AbortSignal, response: ServerResponse): Promise<unknown> {
    const method = request.method ?? "GET";
    if (method === "GET" && url.pathname === "/hello") return { name: HELPER_NAME, protocol: HELPER_PROTOCOL, version, writes } satisfies HelperHello;
    if (method === "GET" && url.pathname === "/found") return findDatabases();
    if (method === "POST" && url.pathname === "/test") return test(await readJson(request));

    const [, group, id = "", ...rest] = url.pathname.split("/");
    if (group !== "connections" || !isLocalId(id)) throw new AppError("not_found", "There is nothing at this address.");
    const action = rest.join("/"), known = open.get(id);
    if (method === "PUT" && !action) {
      const settings = connectionTest.parse(await readJson(request));
      return keep(id, settings.engine, secretsFrom(settings, known), Boolean(settings.allowWrites));
    }
    if (method === "DELETE" && !action) {
      open.delete(id);
      await known?.database.close();
      return { ok: true };
    }
    if (!known) throw new ConnectionError("locked", "The helper was restarted and forgot this password. Enter it again to continue.");
    if (method === "POST" && action === "clone") {
      const { id: twin, database, authSource } = (await readJson(request)) as { id?: unknown; database?: unknown; authSource?: unknown };
      if (typeof twin !== "string" || !isLocalId(twin) || typeof database !== "string") throw new AppError("invalid", "Choose a database.");
      const secrets = { ...known.secrets, database, authSource: typeof authSource === "string" ? authSource : known.secrets.authSource };
      if (Object.keys(missingFields({ ...secrets, engine: known.engine })).length) throw new AppError("invalid", "Choose a database.");
      return keep(twin, known.engine, secrets, false);
    }
    if (method === "POST" && action === "export") {
      const { pieces } = await known.database.export(await readJson(request), signal);
      // Pull the first piece before replying so a bad filter is a proper error, not a broken file.
      const first = await pieces.next();
      response.writeHead(200, { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" });
      // Reads no faster than the page takes it, and stops reading when the page goes away.
      await pipeline(Readable.from((async function* () { if (!first.done) yield first.value; yield* pieces; })()), response);
      return SENT;
    }
    const input = method === "GET" ? Object.fromEntries(url.searchParams) : await readJson(request);
    return known.database.handle(method, action, input, signal);
  }

  const server = http.createServer(async (request, response) => {
    const gone = new AbortController();
    response.once("close", () => { if (!response.writableFinished) gone.abort(); });
    const { port } = server.address() as { port: number };
    const { origin, host } = request.headers;
    // A site can point its own name at 127.0.0.1. The name it used is still in the Host header.
    if (origin !== site || (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`)) {
      response.writeHead(403).end();
      return;
    }
    response.setHeader("Access-Control-Allow-Origin", site);
    response.setHeader("Vary", "Origin");
    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE", "Access-Control-Allow-Headers": `content-type, ${CODE_HEADER}`,
        // Older versions of Chrome ask this before they let a public site reach a private address.
        "Access-Control-Allow-Private-Network": "true", "Access-Control-Max-Age": "600",
      }).end();
      return;
    }
    let answer: Response;
    try {
      if (!same(request.headers[CODE_HEADER], code)) throw new AppError("forbidden", "The helper was started with a different code. Stop it, then copy the command from this page and run it again.");
      const result = await route(request, new URL(request.url ?? "/", `http://${host}`), gone.signal, response);
      if (result === SENT) return;
      answer = Response.json(result ?? { ok: true });
    } catch (error) {
      if (response.headersSent) return void response.destroy();
      answer = errorResponse(error);
    }
    response.writeHead(answer.status, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(await answer.text());
  });

  return { server, async close() {
    server.close();
    server.closeAllConnections();
    await Promise.all([...open.values()].map((o) => o.database.close()));
  } };
}
const SENT = Symbol("sent");
