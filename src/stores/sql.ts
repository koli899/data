import { create } from "zustand";
import { persist } from "zustand/middleware";
import { uuid } from "@/shared/id";
import type { QueryResult } from "@/shared/query";
import { redactSecrets } from "@/shared/sql";

export type SqlTab = { id: string; name: string; sql: string };
type Workspace = { tabs: SqlTab[]; active: string };
type SqlState = {
  spaces: Record<string, Workspace>;
  limit: number;
  timeoutMs: number;
  sideOpen: boolean;
  open: (connectionId: string, tab?: Partial<Omit<SqlTab, "id">>) => string;
  close: (connectionId: string, id: string) => void;
  activate: (connectionId: string, id: string) => void;
  edit: (connectionId: string, id: string, change: Partial<Omit<SqlTab, "id">>) => void;
  set: (change: Partial<Pick<SqlState, "limit" | "timeoutMs" | "sideOpen">>) => void;
};

const nextName = (tabs: SqlTab[]) => {
  let n = tabs.length + 1;
  while (tabs.some((t) => t.name === `Query ${n}`)) n++;
  return `Query ${n}`;
};

export const EMPTY_SPACE: Workspace = { tabs: [], active: "" };

/** Open tabs survive a reload. Passwords written in SQL are masked before anything is stored. */
export const useSql = create<SqlState>()(
  persist(
    (set) => {
      const change = (connectionId: string, fn: (w: Workspace) => Workspace) => set((s) => ({ spaces: { ...s.spaces, [connectionId]: fn(s.spaces[connectionId] ?? EMPTY_SPACE) } }));
      return {
        spaces: {}, limit: 500, timeoutMs: 30_000, sideOpen: true,
        open: (connectionId, tab) => {
          const id = uuid();
          change(connectionId, (w) => ({ tabs: [...w.tabs, { id, name: tab?.name ?? nextName(w.tabs), sql: tab?.sql ?? "" }], active: id }));
          return id;
        },
        close: (connectionId, id) => change(connectionId, (w) => {
          const at = w.tabs.findIndex((t) => t.id === id);
          const tabs = w.tabs.filter((t) => t.id !== id);
          return { tabs, active: w.active === id ? (tabs[Math.min(at, tabs.length - 1)]?.id ?? "") : w.active };
        }),
        activate: (connectionId, active) => change(connectionId, (w) => ({ ...w, active })),
        edit: (connectionId, id, next) => change(connectionId, (w) => ({ ...w, tabs: w.tabs.map((t) => (t.id === id ? { ...t, ...next } : t)) })),
        set: (next) => set(next),
      };
    },
    {
      name: "quarry-sql",
      skipHydration: true,
      partialize: ({ spaces, limit, timeoutMs, sideOpen }) => ({
        limit, timeoutMs, sideOpen,
        spaces: Object.fromEntries(Object.entries(spaces).map(([k, w]) => [k, { ...w, tabs: w.tabs.map((t) => ({ ...t, sql: redactSecrets(t.sql) })) }])),
      }),
    },
  ),
);

export type Failure = { message: string; detail: string | null; hint: string | null; sqlState: string | null; line: number | null; column: number | null; start: number; code: string };
export type Run =
  | { status: "running"; runId: string; startedAt: number; sql: string }
  | { status: "done"; sql: string; result: QueryResult }
  | { status: "failed"; sql: string; failure: Failure };

/** Results live in memory only. Rows never touch browser storage. */
export const useRuns = create<{ runs: Record<string, Run>; put: (tab: string, run: Run | null) => void }>()((set) => ({
  runs: {},
  put: (tab, run) => set((s) => { const { [tab]: _, ...rest } = s.runs; return { runs: run ? { ...rest, [tab]: run } : rest }; }),
}));
