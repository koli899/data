import "server-only";
import net from "node:net";
import mysql from "mysql2";
import type { Cell } from "@/shared/browse";
import { AppError, ConnectionError } from "../../http/errors";
import { classifyAddress, resolveTarget } from "../../security/network-guard";
import type { ConnectionSecrets } from "../types";
import { toConnectionError } from "./errors";
import type { RawField } from "./values";

export type RawResult = { fields: RawField[]; rows: (Buffer | null)[][]; affected: number | null };

export interface MysqlSession {
  /** For SQL we write. Values travel apart from the text, as a server-side prepared statement. */
  query(sql: string, params?: string[]): Promise<Cell[][]>;
  /** The same, one row at a time, reading only as fast as the caller does. */
  stream(sql: string, params: string[]): AsyncIterable<Cell[]>;
  /** For SQL the user wrote. Stops reading after `maxRows`. */
  run(sql: string, maxRows: number): Promise<RawResult>;
}

export type SessionOptions = {
  timeoutMs: number;
  /** read: a READ ONLY transaction. write: autocommit, as MySQL ends a transaction on most DDL anyway. */
  mode: "read" | "write";
  signal?: AbortSignal;
  /** Caps rows on the server for a SELECT that has no LIMIT of its own. */
  selectLimit?: number;
};

export interface MysqlExecutor {
  readonly encrypted: boolean;
  /** As the server prints it, for example 8.4.3. Known after the first session. */
  readonly version: string;
  session<T>(options: SessionOptions, run: (session: MysqlSession) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const CONNECT_TIMEOUT_MS = 8_000;
/** How long a stopped statement may take to end before we hang up on it. */
const STOP_GRACE_MS = 3_000;

/** The parts of the driver we use that its types leave out. */
type Driver = mysql.PoolConnection & { stream: net.Socket; reset(done: (error: Error | null) => void): void };

/**
 * The scanner that decides what is read-only assumes MySQL's normal quoting. These
 * two modes change where a string ends, so a session never runs with them on.
 */
const QUOTING = "REPLACE(REPLACE(REPLACE(@@SESSION.sql_mode, 'ANSI_QUOTES', ''), 'ANSI', ''), 'NO_BACKSLASH_ESCAPES', '')";

/** Quarry relies on what arrived in 8.0.16. Older servers and lookalikes get a clear answer instead of odd failures. */
function assertVersion(raw: string): string {
  const other = /mariadb|tidb/i.exec(raw)?.[0].toLowerCase();
  if (other) {
    const name = other === "mariadb" ? "MariaDB" : "TiDB";
    throw new ConnectionError("unsupported", `This server is ${name}, not MySQL. Quarry doesn't support ${name} yet.`);
  }
  const version = /^\d+\.\d+\.\d+/.exec(raw)?.[0] ?? raw;
  const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number);
  if (major < 8 || (major === 8 && minor === 0 && patch < 16)) {
    throw new ConnectionError("unsupported", `This server runs MySQL ${version}. Quarry needs MySQL 8.0.16 or newer.`);
  }
  return version;
}

export async function createPoolExecutor(secrets: ConnectionSecrets): Promise<MysqlExecutor> {
  const address = await resolveTarget(secrets.host);
  let encrypted = secrets.sslMode !== "disable";
  const verify = secrets.sslMode === "verify-full";

  const config = (): mysql.ConnectionOptions => ({
    // The name is only used to check the certificate. The socket goes to the address that passed the network rules.
    host: secrets.host,
    port: secrets.port,
    stream: () => {
      const socket = net.connect({ host: address, port: secrets.port });
      socket.setNoDelay(true);
      socket.setKeepAlive(true, 10_000);
      return socket;
    },
    user: secrets.username,
    password: secrets.password,
    database: secrets.database,
    charset: "utf8mb4",
    connectTimeout: CONNECT_TIMEOUT_MS,
    connectAttributes: { program_name: "quarry" },
    ...(encrypted ? { ssl: { rejectUnauthorized: verify, verifyIdentity: verify, ...(secrets.sslCa ? { ca: secrets.sslCa } : {}) } } : {}),
    // Without TLS this lets whoever sits on the network path ask for the password, so only on a private network.
    allowPublicKeyRetrieval: classifyAddress(address) === "private",
    // One statement per request, so nothing can be smuggled after a semicolon.
    multipleStatements: false,
    // LOCAL_FILES would let the server ask for files from this machine. IGNORE_SPACE changes which names are reserved.
    flags: ["-LOCAL_FILES", "-IGNORE_SPACE"],
    rowsAsArray: true,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    jsonStrings: true,
  } as mysql.ConnectionOptions);

  const open = () => mysql.createPool({ ...config(), connectionLimit: 4, maxIdle: 1, idleTimeout: 30_000, waitForConnections: true });
  let pool = open();
  let version = "";

  const hangUp = (connection: Driver) => {
    connection.destroy();
    // destroy() only says goodbye politely. A server in the middle of a big answer would keep sending it.
    connection.stream.destroy();
  };

  /** The driver waits for a free connection for as long as it takes. People shouldn't. */
  const take = (from: mysql.Pool) =>
    new Promise<Driver>((resolve, reject) => {
      let late = false;
      const timer = setTimeout(() => {
        late = true;
        reject(new ConnectionError("overloaded", "All connections to this database are busy. Wait for a running query to finish, or cancel it."));
      }, CONNECT_TIMEOUT_MS + 2_000);
      from.getConnection((error, connection) => {
        clearTimeout(timer);
        if (late) return connection?.release();
        if (error) reject(error);
        else resolve(connection as Driver);
      });
    });

  /** Makes the first connection, and with "prefer" goes on without encryption when the server has none. */
  const meet = async () => {
    try {
      (await take(pool)).release();
    } catch (error) {
      if (secrets.sslMode !== "prefer" || (error as { code?: string }).code !== "HANDSHAKE_NO_SSL_SUPPORT") throw toConnectionError(error);
      const old = pool;
      encrypted = false;
      pool = open();
      old.end(() => {});
    }
    met = true;
  };
  let met = false;
  let meeting: Promise<void> | null = null;

  const acquire = async (): Promise<Driver> => {
    // Requests often arrive together. One finds out how to connect, and the rest wait for what it learns.
    if (!met) await (meeting ??= meet().finally(() => { meeting = null; }));
    return take(pool).catch((e) => { throw toConnectionError(e); });
  };

  /** Stops the statement on the server. Closing our socket alone could leave it running. */
  const killQuery = (threadId: number) =>
    new Promise<void>((resolve) => {
      const helper = mysql.createConnection(config()) as unknown as Driver;
      const done = () => { helper.destroy(); resolve(); };
      helper.on("error", done);
      helper.query(`KILL QUERY ${Number(threadId)}`, done);
    });

  return {
    get encrypted() { return encrypted; },
    get version() { return version; },
    async session({ timeoutMs, mode, signal, selectLimit }, work) {
      const cancelled = () => new AppError("cancelled", "Query cancelled.");
      const outOfTime = () => new AppError("timeout", "The query ran past its time limit and was stopped.");
      if (signal?.aborted) throw cancelled();
      const connection = await acquire();
      if (signal?.aborted) {
        connection.release();
        throw cancelled();
      }

      let stopped: (() => AppError) | undefined;
      let discard = false;
      let hang!: (error: unknown) => void;
      const lost = new Promise<never>((_, reject) => { hang = reject; });
      lost.catch(() => {});
      const onError = (error: Error) => { discard = true; hang(toConnectionError(error)); };
      connection.on("error", onError);
      let grace: NodeJS.Timeout | undefined;
      const stop = (reason: () => AppError) => {
        if (stopped) return;
        stopped = reason;
        void killQuery(connection.threadId!);
        grace = setTimeout(() => { hangUp(connection); hang(reason()); }, STOP_GRACE_MS);
      };
      const onAbort = () => stop(cancelled);
      signal?.addEventListener("abort", onAbort, { once: true });
      const timer = setTimeout(() => stop(outOfTime), timeoutMs);

      /** A dropped connection never answers its pending callbacks, so every wait also listens for that. */
      const wait = <R>(start: (done: (error: unknown, value?: R) => void) => void) =>
        Promise.race([lost, new Promise<R>((resolve, reject) => start((error, value) => (error ? reject(error) : resolve(value as R))))]);
      const simple = (sql: string) => wait<mysql.RowDataPacket[][]>((done) => connection.query(sql, (e, rows) => done(e, rows as never)));
      const text = (value: unknown): Cell => (value === null || value === undefined ? null : Buffer.isBuffer(value) ? value.toString("utf8") : String(value));

      const session: MysqlSession = {
        async query(sql, params) {
          const rows = params?.length
            ? await wait<unknown[][]>((done) => connection.execute(sql, params, (e, r) => done(e, r as never)))
            : await wait<unknown[][]>((done) => connection.query(sql, (e, r) => done(e, r as never)));
          // SET and the like answer with a status instead of rows.
          return Array.isArray(rows) ? rows.map((row) => row.map(text)) : [];
        },
        async *stream(sql, params) {
          const rows = connection.execute(sql, params).stream({ highWaterMark: 500 });
          const fail = (error: Error) => rows.destroy(error);
          connection.on("error", fail);
          let finished = false;
          try {
            for await (const row of rows) yield (row as unknown[]).map(text);
            finished = true;
          } finally {
            connection.off("error", fail);
            // Leaving early means unread rows are still on their way, so this connection can't be reused.
            if (!finished) discard = true;
          }
        },
        run: (sql, maxRows) =>
          wait<RawResult>((done) => {
            const result: RawResult = { fields: [], rows: [], affected: null };
            const query = connection.query({ sql, rowsAsArray: true, typeCast: (field: { buffer(): Buffer | null }) => field.buffer() } as mysql.QueryOptions) as unknown as NodeJS.EventEmitter;
            let sets = 0;
            query.on("fields", (fields?: RawField[]) => {
              // A procedure can return several results. The first one is shown.
              if (sets++ === 0 && fields) result.fields = fields.map(({ name, columnType, flags, characterSet, columnLength }: RawField) => ({ name, columnType, flags, characterSet, columnLength }));
            });
            query.on("result", (row: (Buffer | null)[] | mysql.ResultSetHeader) => {
              if (!Array.isArray(row)) { result.affected ??= row.affectedRows; return; }
              if (sets > 1 || discard) return;
              if (result.rows.length < maxRows) { result.rows.push(row); return; }
              // The query has its own, larger LIMIT. Hanging up is the only way not to receive the rest.
              discard = true;
              hangUp(connection);
              done(null, result);
            });
            query.on("error", (error: unknown) => done(error));
            query.on("end", () => done(null, result));
          }),
      };

      try {
        version ||= assertVersion(text((await simple("SELECT VERSION()"))[0][0]) ?? "");
        await simple([
          "SET NAMES utf8mb4",
          `@@SESSION.sql_mode = ${QUOTING}`,
          // Our own timer stops the query. This one is for when that message can't get through.
          `@@SESSION.max_execution_time = ${Math.round(timeoutMs) + 2_000}`,
          ...(mode === "read" ? ["@@SESSION.transaction_read_only = 1"] : []),
          ...(selectLimit ? [`@@SESSION.sql_select_limit = ${Math.round(selectLimit)}`] : []),
        ].join(", "));
        if (mode === "read") await simple("START TRANSACTION READ ONLY");
        const value = await Promise.race([lost, work(session)]);
        // A stopped SLEEP() reports success, so ask our own timer rather than the answer.
        if (stopped) throw stopped();
        return value;
      } catch (error) {
        throw stopped ? stopped() : error;
      } finally {
        clearTimeout(timer);
        clearTimeout(grace);
        signal?.removeEventListener("abort", onAbort);
        // A stopped connection may still have a KILL on its way that would hit the next statement.
        if (!discard && !stopped) {
          // Ends the transaction and drops settings, variables, locks and temporary tables of this request.
          await Promise.race([
            new Promise<void>((resolve, reject) => connection.reset((e) => (e ? reject(e) : resolve()))),
            new Promise<never>((_, reject) => setTimeout(reject, STOP_GRACE_MS, new Error("reset")).unref()),
          ]).catch(() => { discard = true; });
        }
        connection.off("error", onError);
        if (discard || stopped) {
          connection.on("error", () => {});
          hangUp(connection);
        } else {
          connection.release();
        }
      }
    },
    close: () => new Promise((resolve) => pool.end(() => resolve())),
  };
}
