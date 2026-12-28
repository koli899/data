import { create } from "zustand";
import { persist } from "zustand/middleware";

export type Picked = { type: "table"; id: string } | { type: "relation"; id: string } | { type: "schema"; id: string } | null;
export type ColumnMode = "all" | "keys" | "names";
type Point = { x: number; y: number };

type DiagramState = {
  picked: Picked;
  hovered: Picked;
  pick: (picked: Picked) => void;
  hover: (hovered: Picked) => void;
  /** Hand-placed positions per view. Dropped by "Auto layout". */
  positions: Record<string, Record<string, Point>>;
  hidden: Record<string, string[]>;
  place: (key: string, moved: Record<string, Point>) => void;
  resetLayout: (key: string) => void;
  setHidden: (connectionId: string, ids: string[]) => void;
};

export const useDiagram = create<DiagramState>()(
  persist(
    (set) => ({
      picked: null,
      hovered: null,
      pick: (picked) => set({ picked, hovered: null }),
      hover: (hovered) => set({ hovered }),
      positions: {},
      hidden: {},
      place: (key, moved) => set((s) => ({ positions: { ...s.positions, [key]: { ...s.positions[key], ...moved } } })),
      resetLayout: (key) => set((s) => { const { [key]: _, ...positions } = s.positions; return { positions }; }),
      setHidden: (connectionId, ids) => set((s) => ({ hidden: { ...s.hidden, [connectionId]: ids } })),
    }),
    { name: "quarry-diagram", partialize: ({ positions, hidden }) => ({ positions, hidden }) },
  ),
);
