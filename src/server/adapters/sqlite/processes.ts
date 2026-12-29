import "server-only";
import { fork, type ChildProcess } from "node:child_process";
import path from "node:path";
import { AppError, ConnectionError } from "../../http/errors";

export type ChildError = { code: string | null; message: string };
/** The process ended while someone was waiting for it: stopped by us, or crashed on its own. */
export class ProcessEnded extends Error {}

type Reply = { ok?: unknown; error?: ChildError };

/** One helper process. It answers messages in order and serves one session at a time. */
export class SqliteProcess {
  private readonly child: ChildProcess;
  private waiting: { resolve: (value: never) => void; reject: (error: unknown) => void } | null = null;
  readonly ended: Promise<void>;
  alive = true;

  constructor() {
    const script = path.join(/* turbopackIgnore: true */ process.cwd(), "src", "server", "adapters", "sqlite", "child.mjs");
    // Only what SQLite needs to find a place for temporary files. Above all not the encryption key.
    const env = Object.fromEntries(["PATH", "TMPDIR", "TMP", "TEMP", "SystemRoot"].flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])));
    this.child = fork(/* turbopackIgnore: true */ script, [], { env: env as unknown as NodeJS.ProcessEnv, execArgv: [], stdio: ["ignore", "ignore", "ignore", "ipc"] });
    this.child.on("message", (reply: Reply) => {
      const waiting = this.waiting;
      this.waiting = null;
      if (reply.error) waiting?.reject(reply.error);
      else waiting?.resolve(reply.ok as never);
    });
    this.ended = new Promise((resolve) => {
      const end = () => {
        this.alive = false;
        this.waiting?.reject(new ProcessEnded());
        this.waiting = null;
        resolve();
      };
      this.child.once("exit", end);
      this.child.once("error", end);
    });
    // An idle helper mustn't keep Quarry from shutting down.
    this.child.unref();
    this.child.channel?.unref();
  }

  send<T>(message: Record<string, unknown>): Promise<T> {
    if (!this.alive) return Promise.reject(new ProcessEnded());
    return new Promise<T>((resolve, reject) => {
      this.waiting = { resolve, reject };
      this.child.send(message, (error) => { if (error) { this.waiting = null; reject(new ProcessEnded()); } });
    });
  }

  kill() {
    this.child.kill("SIGKILL");
  }
}

const MAX_PROCESSES = 12;
const IDLE_MS = 60_000;
const WAIT_MS = 10_000;

type Idle = { process: SqliteProcess; timer: ReturnType<typeof setTimeout> };
type Pool = { all: Set<SqliteProcess>; idle: Idle[]; queue: (() => void)[] };
const shared = globalThis as { __quarrySqlite?: Pool };
const pool: Pool = (shared.__quarrySqlite ??= (() => {
  const made: Pool = { all: new Set(), idle: [], queue: [] };
  process.once("exit", () => made.all.forEach((p) => p.kill()));
  return made;
})());

/** Takes a waiting process or starts one. All connections share them, so there's a limit for the whole server. */
export async function acquire(signal?: AbortSignal): Promise<SqliteProcess> {
  const until = Date.now() + WAIT_MS;
  for (;;) {
    // Whoever gives up passes the turn on.
    if (signal?.aborted) { pool.queue.shift()?.(); throw new AppError("cancelled", "Query cancelled."); }
    const ready = pool.idle.pop();
    if (ready) {
      clearTimeout(ready.timer);
      if (ready.process.alive) return ready.process;
      continue;
    }
    if (pool.all.size < MAX_PROCESSES) {
      const fresh = new SqliteProcess();
      pool.all.add(fresh);
      void fresh.ended.then(() => { pool.all.delete(fresh); pool.queue.shift()?.(); });
      return fresh;
    }
    const left = until - Date.now();
    if (left <= 0) throw new ConnectionError("overloaded", "The server is busy with other SQLite queries. Try again shortly.");
    await new Promise<void>((resolve) => {
      const go = () => { clearTimeout(timer); signal?.removeEventListener("abort", go); pool.queue = pool.queue.filter((q) => q !== go); resolve(); };
      const timer = setTimeout(go, left);
      signal?.addEventListener("abort", go, { once: true });
      pool.queue.push(go);
    });
  }
}

export function release(done: SqliteProcess) {
  if (!done.alive) return;
  const timer = setTimeout(() => { pool.idle = pool.idle.filter((i) => i.process !== done); done.kill(); }, IDLE_MS);
  timer.unref?.();
  pool.idle.push({ process: done, timer });
  pool.queue.shift()?.();
}
