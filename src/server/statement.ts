import "server-only";
import type { EngineId } from "@/shared/metadata";
import type { QuerySpec } from "@/shared/query";
import { classify, dialectOf, splitStatements, type Dialect } from "@/shared/sql";
import { AppError } from "./http/errors";

export type Checked = { text: string; start: number; kind: ReturnType<typeof classify>; dialect: Dialect };

/** One statement that this connection allows, and that was confirmed if it writes. */
export function checkStatement(spec: QuerySpec, engine: EngineId, writable: boolean, onBlocked?: (verb: string) => void): Checked {
  const dialect = dialectOf(engine);
  const statements = splitStatements(spec.sql, dialect);
  if (statements.length !== 1) throw new AppError("invalid", "Run one statement at a time.");
  const kind = classify(spec.sql, dialect);
  if (spec.mode === "write") {
    if (!writable) {
      onBlocked?.(kind.verb);
      throw new AppError("write_blocked", "This connection is read-only. Turn on writes in its settings first.");
    }
    if (!spec.confirmed) throw new AppError("write_blocked", "Confirm this statement before running it.");
  }
  return { text: statements[0].text, start: statements[0].start, kind, dialect };
}

/** The statement was trimmed before running; report positions in the text that was sent. */
export function shiftPosition(error: unknown, by: number) {
  if (error instanceof AppError && error.extra.sql?.position != null) error.extra.sql.position += by;
  return error;
}

const EARLY_MS = 60_000, EARLY_MAX = 500;

/** Statements that are running now, so that a second request can stop one. */
export class Runs {
  private readonly running = new Map<string, AbortController>();
  /** Runs cancelled before they got here. A slow network can deliver the two requests in the wrong order. */
  private readonly early = new Map<string, number>();

  begin(key: string): AbortSignal {
    if (this.running.has(key)) throw new AppError("conflict", "This query is already running.");
    const controller = new AbortController();
    this.running.set(key, controller);
    if (this.early.delete(key)) controller.abort();
    return controller.signal;
  }

  end(key: string) {
    this.running.delete(key);
  }

  cancel(key: string): { cancelled: boolean } {
    const controller = this.running.get(key);
    controller?.abort();
    if (!controller) {
      for (const [old, at] of this.early) if (this.early.size >= EARLY_MAX || Date.now() - at > EARLY_MS) this.early.delete(old); else break;
      this.early.set(key, Date.now());
    }
    return { cancelled: Boolean(controller) };
  }
}
