import type { CopyReply, CopyRequest, LoadedCopy } from "@/shared/local";
import { ApiError, toApiError } from "../api-error";
import { read } from "./disk";

export type StoredCopy = Pick<LoadedCopy, "data" | "extensions">;
export const copyKey = (id: string) => `copy:${id}`;

type Watch = { onProgress?: (share: number) => void; onPiece?: (piece: string) => void };
type Without<T> = T extends unknown ? Omit<T, "id"> : never;
type Call = Without<CopyRequest>;

const IDLE_MS = 5 * 60_000, OPEN_MS = 60_000, LOAD_MS = 10 * 60_000, USUAL_MS = 30_000;
const cancelled = () => new ApiError("cancelled", "Query cancelled.");

/**
 * One copy and the worker it runs in. The database can only do one thing at a time and can't be
 * interrupted, so requests wait for each other, and stopping one means starting a new worker.
 */
class Copy {
  private worker: Worker | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private stop: ((error: Error) => void) | null = null;
  private running: string | null = null;
  private readonly dropped = new Set<string>();
  private idle: ReturnType<typeof setTimeout> | undefined;
  private nextId = 1;

  constructor(private readonly load: () => Promise<StoredCopy>) {}

  private send<T>(worker: Worker, call: Call, limitMs: number, { onProgress, onPiece }: Watch = {}): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = this.nextId++;
      const settle = (finish: () => void) => {
        clearTimeout(timer);
        worker.removeEventListener("message", listen);
        this.stop = null;
        finish();
      };
      this.stop = (error) => { this.end(); settle(() => reject(error)); };
      const timer = setTimeout(() => this.stop?.(new ApiError("timeout", "The query ran past its time limit and was stopped.")), limitMs);
      const listen = ({ data: reply }: MessageEvent<CopyReply>) => {
        if (reply.id !== id) return;
        if ("progress" in reply) onProgress?.(reply.progress);
        else if ("piece" in reply) onPiece?.(reply.piece);
        else settle(() => (reply.failed ? reject(toApiError(reply.failed.body)) : resolve(reply.result as T)));
      };
      worker.addEventListener("message", listen);
      worker.onerror = () => this.stop?.(new ApiError("internal", "The copy stopped working. It may be too large for this browser."));
      worker.postMessage({ ...call, id });
    });
  }

  private start() {
    return (this.worker = new Worker("/vendor/local/copy-worker.js", { type: "module" }));
  }

  end() {
    clearTimeout(this.idle);
    this.worker?.terminate();
    this.worker = null;
  }

  /** Reads a backup file into a new database, which stays open for what comes next. */
  import(file: Blob, onProgress: (share: number) => void): Promise<LoadedCopy> {
    return this.enqueue(() => this.send<LoadedCopy>(this.start(), { type: "load", file }, LOAD_MS, { onProgress }));
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const task = this.queue.then(() => { clearTimeout(this.idle); return work(); });
    this.queue = task.then(() => {}, () => {}).then(() => { this.idle = setTimeout(() => this.end(), IDLE_MS); });
    return task;
  }

  run<T>(call: Call, { signal, runId, limitMs = USUAL_MS, ...watch }: Watch & { signal?: AbortSignal; runId?: string; limitMs?: number } = {}): Promise<T> {
    return this.enqueue(async () => {
      signal?.throwIfAborted();
      if (!this.worker) {
        const stored = await this.load();
        await this.send(this.start(), { type: "open", ...stored }, OPEN_MS);
      }
      if (runId && this.dropped.delete(runId)) throw cancelled();
      this.running = runId ?? null;
      try {
        return await this.send<T>(this.worker!, call, limitMs, watch);
      } finally {
        this.running = null;
      }
    });
  }

  /** Gives up on whatever is running. */
  abort() {
    this.stop?.(new DOMException("Stopped", "AbortError"));
  }

  cancel(runId: string) {
    if (this.running === runId) this.stop?.(cancelled());
    else this.dropped.add(runId);
    return { cancelled: true };
  }
}

const live = new Map<string, Copy>();
const MOST = 2;

/** Each open copy holds a whole database in memory, so only the latest few stay open. */
function keep(id: string, copy: Copy) {
  live.delete(id);
  live.set(id, copy);
  for (const [old, other] of live) if (live.size > MOST) { other.end(); live.delete(old); } else break;
  return copy;
}

const gone = () => new ApiError("not_found", "This browser no longer has this copy. Browsers can clear it when disk space is short. Delete the connection, then drop the backup file again.");
export const copyOf = (id: string) => keep(id, live.get(id) ?? new Copy(async () => {
  const stored = await read<StoredCopy>(copyKey(id));
  if (!stored) throw gone();
  return stored;
}));

export async function importBackup(id: string, file: Blob, onProgress: (share: number) => void, signal: AbortSignal): Promise<LoadedCopy> {
  const copy = new Copy(async () => { const stored = await read<StoredCopy>(copyKey(id)); if (!stored) throw gone(); return stored; });
  signal.addEventListener("abort", () => copy.abort(), { once: true });
  try {
    const loaded = await copy.import(file, onProgress);
    keep(id, copy);
    return loaded;
  } catch (error) {
    copy.end();
    throw error;
  }
}
export const endCopy = (id: string) => { live.get(id)?.end(); live.delete(id); };
