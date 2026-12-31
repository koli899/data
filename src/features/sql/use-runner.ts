"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "sonner";
import { api, ApiError, errorMessage } from "@/lib/api";
import { keys } from "@/lib/queries";
import { uuid } from "@/shared/id";
import type { QueryResult } from "@/shared/query";
import { changesSchema, classify, type Dialect } from "@/shared/sql";
import { useRuns, useSql, type Failure } from "@/stores/sql";
import { locate } from "./editor";

export type Target = { text: string; start: number };

export function useRunner(connectionId: string, dialect: Dialect) {
  const client = useQueryClient();
  const put = useRuns((s) => s.put);

  const run = useCallback(async (tab: { id: string; sql: string }, target: Target, confirmed = false) => {
    if (useRuns.getState().runs[tab.id]?.status === "running") return;
    const { limit, timeoutMs } = useSql.getState();
    const runId = uuid();
    const kind = classify(target.text, dialect);
    put(tab.id, { status: "running", runId, startedAt: Date.now(), sql: target.text });
    // A tab can be cleared or run again while the answer is on its way.
    const current = () => { const now = useRuns.getState().runs[tab.id]; return now?.status === "running" && now.runId === runId; };
    try {
      const result = await api<QueryResult>(`/connections/${connectionId}/query`, { body: { runId, sql: target.text, limit, timeoutMs, mode: kind.readOnly ? "read" : "write", confirmed } });
      if (current()) put(tab.id, { status: "done", sql: target.text, result });
      if (!kind.readOnly) {
        void client.invalidateQueries({ queryKey: keys.browse(connectionId) });
        if (changesSchema(kind.verb, dialect)) void client.invalidateQueries({ queryKey: keys.snapshot(connectionId) });
      }
    } catch (error) {
      const sql = error instanceof ApiError ? error.detail.sql : undefined;
      const failure: Failure = {
        message: errorMessage(error), detail: sql?.detail ?? null, hint: sql?.hint ?? null, sqlState: sql?.sqlState ?? null, start: target.start,
        code: error instanceof ApiError ? error.code : "internal", ...locate(tab.sql, target.start, sql?.position ?? null),
      };
      if (current()) put(tab.id, { status: "failed", sql: target.text, failure });
    }
    void client.invalidateQueries({ queryKey: ["history"] });
  }, [client, connectionId, dialect, put]);

  const cancel = useCallback(async (tabId: string) => {
    const now = useRuns.getState().runs[tabId];
    if (now?.status !== "running") return;
    try { await api(`/connections/${connectionId}/query/cancel`, { body: { runId: now.runId } }); }
    catch (error) { toast.error(errorMessage(error)); }
  }, [connectionId]);

  /** One after another, stopping at the first that doesn't succeed. */
  const runAll = useCallback(async (tab: { id: string; sql: string }, targets: Target[], confirmed = false) => {
    let done = 0;
    for (const target of targets) {
      await run(tab, target, confirmed);
      if (useRuns.getState().runs[tab.id]?.status !== "done") break;
      done++;
    }
    if (done === targets.length) toast.success(`${done} statements ran`);
    else if (done > 0) toast.error(`Stopped after ${done} of ${targets.length} statements. The earlier ones took effect.`);
  }, [run]);

  return { run, runAll, cancel };
}
