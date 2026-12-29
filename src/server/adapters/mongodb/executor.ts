import "server-only";
import type { LookupFunction } from "node:net";
import { MongoClient, type ClientSession, type Db, type Document, type MongoClientOptions } from "mongodb";
import { AppError, ConnectionError } from "../../http/errors";
import { resolveTarget } from "../../security/network-guard";
import type { ConnectionSecrets } from "../types";
import { isStalePrimary, isWrongLogin, toConnectionError } from "./errors";
import { findSeeds, knock, type Seed, type TlsSettings } from "./hosts";

export type Hello = { isWritablePrimary?: boolean; msg?: string; setName?: string; secondary?: boolean; arbiterOnly?: boolean; maxWireVersion?: number };

export interface MongoSession {
  /** The connection's own database, or another one on the same server. */
  db(name?: string): Db;
  /** To pass along with everything: ties the work to this session, so it can be stopped, and gives it the time that is left. */
  readonly options: { session: ClientSession; maxTimeMS: number };
  /** One command to the server, answered with ordinary JavaScript numbers. For our own questions. */
  command(command: Document, on?: string): Promise<Document>;
  /** One command to the opened database, answered with the types that are stored. The driver only passes a time limit on when it's part of the command. */
  run(command: Document, on?: string): Promise<Document>;
}
export type SessionOptions = { timeoutMs: number; signal?: AbortSignal };

const CONNECT_TIMEOUT_MS = 8_000;
const STOP_GRACE_MS = 3_000;
const WAIT_MS = 10_000;
/** Sessions at the same time. The pool has one connection more, so a full house can still be told to stop. */
const SLOTS = 4;
/** MongoDB 5.0. Older servers can't group by month or rank within a group. */
const OLDEST_WIRE = 13;

type Live = { client: MongoClient; hello: Hello; version: string; encrypted: boolean; authSource: string | null };

export class MongoExecutor {
  private live: Promise<Live> | null = null;
  private busy = 0;
  private readonly waiting: (() => void)[] = [];
  private closed = false;

  constructor(private readonly secrets: ConnectionSecrets) {}

  get database() {
    return this.secrets.database;
  }

  /** What the server said about itself when the connection opened. */
  async about() {
    const { hello, version, encrypted, authSource } = await this.ready();
    return { hello, version, encrypted, authSource };
  }

  private async ready(): Promise<Live> {
    if (this.closed) throw new ConnectionError("lost", "This connection was closed. Reconnect to continue.");
    const live = (this.live ??= this.open());
    live.catch(() => { if (this.live === live) this.live = null; });
    return live;
  }

  private drop(live: Live) {
    void this.live?.then((now) => { if (now === live) this.live = null; }, () => {});
    void live.client.close(true).catch(() => {});
  }

  private async open(): Promise<Live> {
    try {
      const found = await findSeeds(this.secrets);
      const { sslMode, sslCa, username, password, database } = this.secrets;
      const secure: TlsSettings | null = sslMode === "disable" ? null : { rejectUnauthorized: sslMode === "verify-full", ...(sslCa ? { ca: sslCa } : {}) };

      const reach = async (seed: Seed) => {
        const address = await resolveTarget(seed.host);
        let encrypted = secure !== null;
        try {
          await knock(seed, address, CONNECT_TIMEOUT_MS, secure);
        } catch (error) {
          // "Prefer" goes on without encryption when the server has none. Servers found through DNS always have it.
          if (sslMode !== "prefer" || found.srv || !/^(ECONNRESET|EPROTO|EPIPE|ERR_SSL.*)$/.test((error as { code?: string }).code ?? "")) throw error;
          await knock(seed, address, CONNECT_TIMEOUT_MS, null);
          encrypted = false;
        }
        const connect = (login: Pick<MongoClientOptions, "auth" | "authSource">) => this.connect(seed, address, encrypted ? secure : null, found.loadBalanced, login);
        return { encrypted, connect };
      };
      type Door = Awaited<ReturnType<typeof reach>>;

      const login = async ({ connect, encrypted }: Door): Promise<Live> => {
        // The user can be kept in any database. Nearly always it's admin, and otherwise the one being opened.
        const sources = !username ? [null] : this.secrets.authSource ? [this.secrets.authSource] : [...new Set([found.authSource ?? "admin", database].filter(Boolean))];
        let failure: unknown;
        for (const authSource of sources) {
          const client = connect(authSource === null ? {} : { auth: { username, password }, authSource });
          try {
            await client.connect();
            const hello = (await client.db("admin").command({ hello: 1 }, { promoteValues: true })) as Hello;
            if ((hello.maxWireVersion ?? 0) < OLDEST_WIRE) throw new ConnectionError("failed", "This server is too old. Quarry works with MongoDB 5.0 or later.");
            const { version } = await client.db("admin").command({ buildInfo: 1 }, { promoteValues: true });
            return { client, hello, version: String(version), encrypted, authSource };
          } catch (error) {
            await client.close(true).catch(() => {});
            failure = error;
            if (!isWrongLogin(error)) throw error;
          }
        }
        throw failure;
      };

      if (found.list.length === 1 || found.loadBalanced) return await login(await reach(found.list[0]));
      return await login(await this.pickPrimary(found.list.map(reach)));
    } catch (error) {
      throw toConnectionError(error, this.secrets.sslMode);
    }
  }

  /** Of several servers in a set, only the primary takes writes and always has the latest data. Without one, any that can be read will do. */
  private async pickPrimary(doors: Promise<{ encrypted: boolean; connect: (login: object) => MongoClient }>[]) {
    type Door = Awaited<(typeof doors)[number]>;
    const looks = doors.map(async (reaching) => {
      const door = await reaching, client = door.connect({});
      try {
        const hello = (await client.db("admin").command({ hello: 1 }, { promoteValues: true })) as Hello;
        return { door, hello };
      } finally {
        void client.close(true).catch(() => {});
      }
    });
    const isPrimary = async (look: (typeof looks)[number]): Promise<Door> => {
      const { door, hello } = await look;
      if (hello.isWritablePrimary || hello.msg === "isdbgrid") return door;
      throw new Error("not the primary");
    };
    const primary = await Promise.any(looks.map(isPrimary)).catch(() => null);
    if (primary) return primary;
    const settled = await Promise.allSettled(looks);
    for (const s of settled) if (s.status === "fulfilled" && s.value.hello.secondary) return s.value.door;
    const failed = settled.find((s) => s.status === "rejected");
    throw failed ? failed.reason : new ConnectionError("failed", "None of these servers can be read right now. The set may be choosing a new primary. Try again shortly.");
  }

  private connect({ host, port }: Seed, address: string, secure: TlsSettings | null, loadBalanced: boolean, login: Pick<MongoClientOptions, "auth" | "authSource">) {
    // The name is only used to check the certificate. The socket goes to the address that passed the network rules.
    const lookup: LookupFunction = (_name, options, done) => {
      const family = address.includes(":") ? 6 : 4;
      if (options.all) done(null, [{ address, family }]);
      else done(null, address, family);
    };
    const place = host.includes(":") ? `[${host}]` : host;
    // directConnection also keeps the driver from following a server to its neighbours, which nobody has checked.
    return new MongoClient(`mongodb://${place}:${port}/?${loadBalanced ? "loadBalanced=true" : "directConnection=true"}`, {
      ...login, lookup,
      ...(secure ? { tls: true, tlsAllowInvalidCertificates: !secure.rejectUnauthorized, tlsAllowInvalidHostnames: !secure.rejectUnauthorized, ...(secure.ca ? { ca: secure.ca } : {}) } : { tls: false }),
      appName: "quarry", maxPoolSize: SLOTS + 1, minPoolSize: 0, maxIdleTimeMS: 30_000, waitQueueTimeoutMS: WAIT_MS,
      connectTimeoutMS: CONNECT_TIMEOUT_MS, serverSelectionTimeoutMS: CONNECT_TIMEOUT_MS, ...(loadBalanced ? {} : { serverMonitoringMode: "poll", heartbeatFrequencyMS: 30_000 }),
      // Values keep the type they're stored with: 5 and 5.0 differ here, and a long has more digits than a JavaScript number.
      promoteValues: false, promoteLongs: false, bsonRegExp: true, enableUtf8Validation: false,
    });
  }

  private async slot(signal?: AbortSignal): Promise<() => void> {
    if (this.busy >= SLOTS) {
      await new Promise<void>((resolve, reject) => {
        const leave = () => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); const at = this.waiting.indexOf(go); if (at >= 0) this.waiting.splice(at, 1); };
        const go = () => { leave(); resolve(); };
        const onAbort = () => { leave(); reject(new AppError("cancelled", "Query cancelled.")); };
        const timer = setTimeout(() => { leave(); reject(new ConnectionError("overloaded", "All connections to this database are busy. Wait for a running query to finish, or cancel it.")); }, WAIT_MS);
        signal?.addEventListener("abort", onAbort, { once: true });
        this.waiting.push(go);
      });
    } else this.busy++;
    let left = false;
    return () => {
      if (left) return;
      left = true;
      // The place goes straight to the next in line, so nobody can slip in between.
      const next = this.waiting.shift();
      if (next) next();
      else this.busy--;
    };
  }

  async session<T>({ timeoutMs, signal }: SessionOptions, work: (session: MongoSession) => Promise<T>): Promise<T> {
    const cancelled = () => new AppError("cancelled", "Query cancelled.");
    const outOfTime = () => new AppError("timeout", "The query ran past its time limit and was stopped.");
    if (signal?.aborted) throw cancelled();
    const free = await this.slot(signal);
    let live: Live;
    try {
      live = await this.ready();
    } catch (error) {
      free();
      throw error;
    }
    const { client } = live;
    const session = client.startSession({ causalConsistency: false });
    const until = Date.now() + timeoutMs;
    let stopped: (() => AppError) | undefined;
    let hang!: (error: unknown) => void;
    const stuck = new Promise<never>((_, reject) => { hang = reject; });
    stuck.catch(() => {});
    let grace: NodeJS.Timeout | undefined;
    const stop = (reason: () => AppError) => {
      if (stopped) return;
      stopped = reason;
      // Ends whatever this session is doing on the server. Hanging up alone could leave it running.
      if (session.id) void client.db("admin").command({ killSessions: [session.id] }).catch(() => {});
      grace = setTimeout(() => { this.drop(live); hang(reason()); }, STOP_GRACE_MS);
    };
    const onAbort = () => stop(cancelled);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    const timer = setTimeout(() => stop(outOfTime), timeoutMs);

    const send = async (command: Document, on: string, how: { promoteValues?: boolean; promoteLongs?: boolean }) => {
      if (stopped) throw stopped();
      return client.db(on).command({ ...command, maxTimeMS: Math.max(1, until - Date.now() + 1_000) }, { session, ...how });
    };
    const context: MongoSession = {
      db: (name) => client.db(name ?? this.secrets.database),
      get options() {
        // Our own timer comes first. The server's is for when that message can't get through.
        return { session, maxTimeMS: Math.max(1, until - Date.now() + 1_000) };
      },
      command: (command, on = "admin") => send(command, on, { promoteValues: true, promoteLongs: true }),
      run: (command, on = this.secrets.database) => send(command, on, {}),
    };
    try {
      const value = await Promise.race([stuck, work(context)]);
      if (stopped) throw stopped();
      return value;
    } catch (error) {
      if (isStalePrimary(error)) this.drop(live);
      throw stopped ? stopped() : error;
    } finally {
      clearTimeout(timer);
      clearTimeout(grace);
      signal?.removeEventListener("abort", onAbort);
      void session.endSession().catch(() => {});
      free();
    }
  }

  async close() {
    this.closed = true;
    await this.live?.then((live) => live.client.close(true)).catch(() => {});
  }
}
