import "server-only";
import path from "node:path";
import { Worker } from "node:worker_threads";
import type { PgExecutor, PgSession, RawResult } from "../adapters/postgres/executor";
import { env } from "../env";
import { AppError, ConnectionError } from "../http/errors";

type Reply = { id: number; result?: RawResult; error?: { message: string; code?: string } };

const IDLE_MS = 10 * 60_000;

/**
 * The sample database behind the same interface as a network connection, so demo
 * mode runs the production adapter. It has one session, so callers queue.
 */
export class SampleExecutor implements PgExecutor {
  readonly encrypted = null;
  private worker: Worker | null = null;
  private booted: Promise<Worker> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private pending = new Map<number, (reply: Reply) => void>();
  private nextId = 1;
  private idle: ReturnType<typeof setTimeout> | undefined;

  private start(): Promise<Worker> {
    return (this.booted ??= new Promise<Worker>((resolve, reject) => {
      const root = /* turbopackIgnore: true */ process.cwd();
      const worker = new Worker(path.join(root, "sample", "worker.mjs"), {
        workerData: { dir: path.join(env.dataDir, "sample"), sqlDir: path.join(root, "sample") },
      });
      worker.unref();
      this.worker = worker;
      const fail = (message: string) => {
        this.kill(worker);
        reject(new ConnectionError("failed", message));
      };
      worker.once("error", () => fail("The sample database couldn't start."));
      worker.on("message", (reply: Reply & { ready?: boolean }) => {
        if (reply.ready === true) resolve(worker);
        else if (reply.ready === false) fail("The sample database couldn't be prepared.");
        else this.pending.get(reply.id)?.(reply);
      });
    }));
  }

  private kill(worker = this.worker) {
    if (worker !== this.worker) return;
    void worker?.terminate();
    this.worker = null;
    this.booted = null;
    for (const settle of this.pending.values()) settle({ id: 0, error: { message: "terminated", code: "57014" } });
    this.pending.clear();
  }

  session: PgExecutor["session"] = (options, run) => {
    const task = this.queue.then(async () => {
      if (options.mode === "write") throw new AppError("write_blocked", "The sample database is read-only.");
      if (options.signal?.aborted) throw new AppError("cancelled", "Query cancelled.");
      const worker = await this.start();
      // The cancel may have arrived while the worker was starting.
      if (options.signal?.aborted) throw new AppError("cancelled", "Query cancelled.");
      clearTimeout(this.idle);

      const send = (text: string, params?: string[]) =>
        new Promise<RawResult>((resolve, reject) => {
          const id = this.nextId++;
          this.pending.set(id, (reply) => {
            this.pending.delete(id);
            if (reply.error) reject(reply.error);
            else resolve(reply.result!);
          });
          worker.postMessage({ id, text, params });
        });
      const session: PgSession = { query: send };

      const timer = setTimeout(() => this.kill(worker), options.timeoutMs);
      const onAbort = () => this.kill(worker);
      options.signal?.addEventListener("abort", onAbort, { once: true });
      try {
        await send("BEGIN TRANSACTION READ ONLY");
        await send("SELECT 1"); // Takes a snapshot, after which the transaction can't become writable.
        return await run(session);
      } catch (error) {
        if (options.signal?.aborted) throw new AppError("cancelled", "Query cancelled.");
        throw error;
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        if (this.worker === worker) {
          await send("ROLLBACK").catch(() => this.kill(worker));
          await send("DISCARD ALL").catch(() => {});
          this.idle = setTimeout(() => this.kill(worker), IDLE_MS);
          this.idle.unref?.();
        }
      }
    });
    this.queue = task.catch(() => {});
    return task;
  };

  async close() {
    /* Shared by every user, so it outlives any one connection. */
  }
}
