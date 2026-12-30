import "server-only";
import pg from "pg";
import type { Cell } from "@/shared/browse";
import { AppError } from "../../http/errors";
import { resolveTarget } from "../../security/network-guard";
import type { ConnectionSecrets } from "../types";
import { toConnectionError } from "./errors";

export type RawResult = { fields: { name: string; oid: number }[]; rows: Cell[][]; command: string; rowCount: number | null };

export interface PgSession {
  query(text: string, params?: string[]): Promise<RawResult>;
}

export type SessionOptions = {
  timeoutMs: number;
  /** read: READ ONLY transaction. write: autocommit, for statements that can't run in a transaction. */
  mode: "read" | "write";
  signal?: AbortSignal;
};

/** Runs SQL somewhere: a pooled network connection, or the in-process sample database. */
export interface PgExecutor {
  readonly encrypted: boolean | null;
  session<T>(options: SessionOptions, run: (session: PgSession) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Keep every value as Postgres printed it. Parsing to JS numbers or dates loses precision. */
const RAW_TYPES = { getTypeParser: () => (value: string) => value };

const CONNECT_TIMEOUT_MS = 8_000;

function sslOptions(secrets: ConnectionSecrets) {
  if (secrets.sslMode === "disable") return false as const;
  const verify = secrets.sslMode === "verify-full";
  return {
    rejectUnauthorized: verify,
    // We dial an IP address, so the certificate must be checked against the real name.
    servername: /^[\d.]+$|:/.test(secrets.host) ? undefined : secrets.host,
    ...(secrets.sslCa ? { ca: secrets.sslCa } : {}),
  };
}

export async function createPoolExecutor(secrets: ConnectionSecrets): Promise<PgExecutor> {
  const address = await resolveTarget(secrets.host);
  const config = (ssl: ReturnType<typeof sslOptions>): pg.PoolConfig => ({
    host: address,
    port: secrets.port,
    database: secrets.database,
    user: secrets.username,
    password: secrets.password,
    ssl,
    max: 4,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    keepAlive: true,
    application_name: "usequery",
    // Finishing a TCP handshake is not the same as getting an answer.
    query_timeout: 11 * 60_000,
  });

  let ssl = sslOptions(secrets);
  let pool = new pg.Pool(config(ssl));
  const guard = (p: pg.Pool) => p.on("error", () => { /* idle client dropped; the next query reconnects */ });
  guard(pool);

  const acquire = async (): Promise<pg.PoolClient> => {
    const tried = pool;
    try {
      return await tried.connect();
    } catch (error) {
      if (secrets.sslMode === "prefer" && /does not support SSL/i.test((error as Error).message)) {
        // Several requests can find this out together. The first one switches, the rest follow it.
        if (pool === tried) {
          ssl = false;
          pool = new pg.Pool(config(false));
          guard(pool);
          void tried.end().catch(() => {});
        }
        return pool.connect().catch((e) => { throw toConnectionError(e); });
      }
      throw toConnectionError(error);
    }
  };

  /** Stops the statement on the server. Closing our socket alone would leave it running. */
  const cancelBackend = async (pid: number) => {
    const client = new pg.Client(config(ssl) as pg.ClientConfig);
    client.on("error", () => {});
    try {
      await client.connect();
      await client.query("SELECT pg_cancel_backend($1)", [pid]);
    } catch { /* best effort: statement_timeout still ends it */ } finally {
      await client.end().catch(() => {});
    }
  };

  return {
    get encrypted() { return Boolean(ssl); },
    async session({ timeoutMs, mode, signal }, run) {
      if (signal?.aborted) throw new AppError("cancelled", "Query cancelled.");
      const client = await acquire();
      if (signal?.aborted) {
        client.release();
        throw new AppError("cancelled", "Query cancelled.");
      }
      const pid = (client as unknown as { processID: number }).processID;
      const onAbort = () => void cancelBackend(pid);
      signal?.addEventListener("abort", onAbort, { once: true });
      let broken: Error | undefined;
      const onError = (e: Error) => { broken = e; };
      client.on("error", onError);

      const session: PgSession = {
        async query(text, params) {
          const result = await client.query({
            text, values: params, rowMode: "array", types: RAW_TYPES,
            // Extended protocol accepts exactly one statement, so nothing can be smuggled after a semicolon.
            queryMode: "extended",
          } as unknown as pg.QueryArrayConfig);
          return {
            fields: (result.fields ?? []).map((f) => ({ name: f.name, oid: f.dataTypeID })),
            rows: (result.rows ?? []) as Cell[][],
            command: result.command ?? "",
            rowCount: result.rowCount ?? null,
          };
        },
      };
      try {
        if (mode === "read") await session.query("BEGIN TRANSACTION READ ONLY");
        // Runs first on purpose: once a query has run, Postgres refuses SET TRANSACTION READ WRITE.
        await session.query(
          "SELECT set_config('statement_timeout', $1, $2::boolean), set_config('idle_in_transaction_session_timeout', '60000', $2::boolean)",
          [String(timeoutMs), String(mode === "read")],
        );
        return await run(session);
      } catch (error) {
        if (signal?.aborted) throw new AppError("cancelled", "Query cancelled.");
        if (broken) throw toConnectionError(broken);
        throw error;
      } finally {
        signal?.removeEventListener("abort", onAbort);
        // The request to stop travels on its own connection and can arrive late. By then this one
        // could be running someone else's statement, so it isn't used again.
        if (signal?.aborted) broken ??= new Error("cancelled");
        if (!broken) {
          try {
            await client.query("ROLLBACK");
            // User SQL can change session settings. Never hand those to the next request.
            await client.query("DISCARD ALL");
          } catch (e) { broken = e as Error; }
        }
        client.off("error", onError);
        client.release(broken);
      }
    },
    async close() {
      await pool.end().catch(() => {});
    },
  };
}
