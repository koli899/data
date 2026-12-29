import "server-only";
import type { Cell } from "@/shared/browse";
import { AppError, ConnectionError } from "../../http/errors";
import { locate, type Located } from "./files";
import { acquire, ProcessEnded, release, type SqliteProcess } from "./processes";

/** A result column as SQLite describes it: the declared type of the table column behind it, if there is one, and what was really in it. */
export type RawColumn = { name: string; type: string | null; kinds: ("integer" | "real" | "text" | "blob")[] };
export type RawResult = { columns: RawColumn[]; rows: Cell[][]; affected: number | null };
type SessionOptions = { timeoutMs: number; mode: "read" | "write"; signal?: AbortSignal };

export type SqliteSession = {
  file: Located;
  query(sql: string, params?: (string | null)[]): Promise<Cell[][]>;
  /** The answers in order, with null for a question that failed. */
  batch(sqls: string[]): Promise<(Cell[][] | null)[]>;
  run(sql: string, limit: number, cell: number): Promise<RawResult>;
  stream(sql: string, params: (string | null)[], size: number): AsyncGenerator<Cell[][]>;
};

/** How long SQLite waits for another program that is writing to the file. */
const BUSY_MS = 4_000;
const MAX_SESSIONS = 3;
/** Questions per message. Asking one by one takes ten times as long for a file with many tables. */
const BATCH = 200;

/** Opens the file anew for every session, so nothing one statement sets can reach the next. */
export class SqliteExecutor {
  private active = 0;
  private queue: (() => void)[] = [];

  constructor(readonly name: string) {}

  async session<T>(options: SessionOptions, run: (session: SqliteSession) => Promise<T>): Promise<T> {
    // Checked every time: the file or a link to it may have been replaced since.
    const file = await locate(this.name);
    await this.enter(options.signal);
    try {
      const child = await acquire(options.signal);
      return await this.within(child, file, options, run);
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }

  private async enter(signal?: AbortSignal) {
    while (this.active >= MAX_SESSIONS) {
      await new Promise<void>((resolve) => {
        const go = () => { signal?.removeEventListener("abort", go); this.queue = this.queue.filter((q) => q !== go); resolve(); };
        signal?.addEventListener("abort", go, { once: true });
        this.queue.push(go);
      });
      // Whoever gives up passes the turn on.
      if (signal?.aborted) { this.queue.shift()?.(); throw new AppError("cancelled", "Query cancelled."); }
    }
    this.active++;
  }

  private async within<T>(child: SqliteProcess, file: Located, { timeoutMs, mode, signal }: SessionOptions, run: (session: SqliteSession) => Promise<T>): Promise<T> {
    let stopped: "timeout" | "cancelled" | null = null;
    const stop = (why: "timeout" | "cancelled") => { stopped ??= why; child.kill(); };
    const timer = setTimeout(() => stop("timeout"), timeoutMs);
    const onAbort = () => stop("cancelled");
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    const session: SqliteSession = {
      file,
      query: async (sql, params) => (await child.send<{ rows: Cell[][] }>({ action: "query", sql, params })).rows,
      batch: async (sqls) => {
        const out: (Cell[][] | null)[] = [];
        for (let i = 0; i < sqls.length; i += BATCH) out.push(...(await child.send<(Cell[][] | null)[]>({ action: "batch", sqls: sqls.slice(i, i + BATCH) })));
        return out;
      },
      run: (sql, limit, cell) => child.send<RawResult>({ action: "run", sql, limit, cell }),
      async *stream(sql, params, size) {
        let batch = await child.send<{ rows: Cell[][]; done: boolean }>({ action: "start", sql, params });
        for (;;) {
          yield batch.rows;
          if (batch.done) return;
          batch = await child.send({ action: "next", size });
        }
      },
    };
    try {
      await child.send({ action: "open", file: file.file, mode, wait: Math.min(BUSY_MS, timeoutMs) });
      return await run(session);
    } catch (error) {
      if (!(error instanceof ProcessEnded)) throw error;
      // An interrupted change is undone by the next program that opens the file for writing. Until then nobody can read it, so do it now.
      if (mode === "write") await child.ended.then(() => this.recover(file));
      if (stopped === "cancelled") throw new AppError("cancelled", "Query cancelled.");
      if (stopped === "timeout") throw new AppError("timeout", "The query ran past its time limit and was stopped.");
      throw new ConnectionError("failed", "SQLite stopped unexpectedly while it worked on this file. The file may be damaged.");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (stopped) await child.ended;
      else if (child.alive) await child.send({ action: "close" }).then(() => release(child), () => child.kill());
    }
  }

  private async recover(file: Located) {
    const child = await acquire();
    try {
      await child.send({ action: "open", file: file.file, mode: "write", wait: BUSY_MS });
      await child.send({ action: "query", sql: "SELECT count(*) FROM sqlite_schema" });
      await child.send({ action: "close" });
      release(child);
    } catch {
      child.kill();
    }
  }
}
