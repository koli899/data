"use client";
import { cn } from "@/lib/utils";
import { CONNECTION_STATES, type ConnectionState } from "@/shared/connection";
import { useHealth } from "@/lib/queries";
import { useUi } from "@/stores/ui";
import { useEffect, useRef } from "react";

const DOT = { ok: "bg-ok", danger: "bg-danger", warn: "bg-warn", neutral: "bg-ink-3" } as const;

export function StatusDot({ state, className }: { state: ConnectionState; className?: string }) {
  const { tone } = CONNECTION_STATES[state];
  return (
    <span className={cn("relative flex size-2 shrink-0", className)} aria-hidden>
      {state === "connecting" && <span className="absolute inset-0 rounded-full bg-ink-3 animate-[pulse-ring_1.4s_ease-out_infinite]" />}
      <span className={cn("relative size-2 rounded-full", DOT[tone])} />
    </span>
  );
}

export function useConnectionState(id: string | undefined): { state: ConnectionState; message: string; latencyMs: number | null } {
  const health = useHealth(id);
  if (health.data) return health.data;
  if (health.isError) return { state: "failed", message: health.error.message, latencyMs: null };
  return { state: "connecting", message: "Opening a connection…", latencyMs: null };
}

/** Turns state changes on the open connection into notifications. */
export function useStatusNotices(id: string | undefined, name: string | undefined) {
  const { state, message } = useConnectionState(id);
  const notify = useUi((s) => s.notify);
  const last = useRef<{ id?: string; state?: ConnectionState }>({});
  useEffect(() => {
    if (!id || state === "connecting") return;
    const before = last.current;
    last.current = { id, state };
    if (before.id !== id || !before.state || before.state === state) return;
    if (state === "connected") notify({ tone: "ok", title: `${name} is connected again` });
    else if (before.state === "connected") notify({ tone: "danger", title: `${name}: ${CONNECTION_STATES[state].label.toLowerCase()}`, body: message });
  }, [id, name, state, message, notify]);
}
