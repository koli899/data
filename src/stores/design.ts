import { create } from "zustand";
import { persist } from "zustand/middleware";
import { EMPTY_DRAFT, type Draft } from "@/shared/design";

type DesignState = {
  drafts: Record<string, Draft>;
  past: Record<string, Draft[]>;
  future: Record<string, Draft[]>;
  /** `merge` folds a burst of typing into one undo step. */
  change: (connectionId: string, fn: (draft: Draft) => Draft, merge?: string) => void;
  undo: (connectionId: string) => void;
  redo: (connectionId: string) => void;
};
let lastMerge: { key: string; at: number } | null = null;

/** Drafts are table and column names, kept in this browser. Nothing runs until the SQL is run. */
export const useDesign = create<DesignState>()(
  persist(
    (set) => ({
      drafts: {}, past: {}, future: {},
      change: (id, fn, merge) => set((s) => {
        const before = s.drafts[id] ?? EMPTY_DRAFT;
        const after = fn(before);
        if (after === before) return s;
        const folded = merge && lastMerge?.key === merge && Date.now() - lastMerge.at < 900;
        lastMerge = merge ? { key: merge, at: Date.now() } : null;
        return { drafts: { ...s.drafts, [id]: after }, future: { ...s.future, [id]: [] }, past: folded ? s.past : { ...s.past, [id]: [...(s.past[id] ?? []), before].slice(-60) } };
      }),
      undo: (id) => set((s) => {
        const past = s.past[id] ?? [];
        if (!past.length) return s;
        lastMerge = null;
        return { drafts: { ...s.drafts, [id]: past.at(-1)! }, past: { ...s.past, [id]: past.slice(0, -1) }, future: { ...s.future, [id]: [s.drafts[id] ?? EMPTY_DRAFT, ...(s.future[id] ?? [])] } };
      }),
      redo: (id) => set((s) => {
        const [next, ...rest] = s.future[id] ?? [];
        if (!next) return s;
        lastMerge = null;
        return { drafts: { ...s.drafts, [id]: next }, future: { ...s.future, [id]: rest }, past: { ...s.past, [id]: [...(s.past[id] ?? []), s.drafts[id] ?? EMPTY_DRAFT] } };
      }),
    }),
    { name: "quarry-design", skipHydration: true, partialize: ({ drafts }) => ({ drafts }) },
  ),
);
