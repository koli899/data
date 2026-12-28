import { create } from "zustand";
import { persist } from "zustand/middleware";

export type GridLayout = { order: string[]; hidden: string[]; widths: Record<string, number> };
export const EMPTY_LAYOUT: GridLayout = { order: [], hidden: [], widths: {} };

/** Column order, widths and visibility per table. Names only, never data. */
export const useGridLayouts = create<{ layouts: Record<string, GridLayout>; setLayout: (key: string, layout: GridLayout) => void }>()(
  persist((set) => ({ layouts: {}, setLayout: (key, layout) => set((s) => ({ layouts: { ...s.layouts, [key]: layout } })) }), { name: "quarry-grid" }),
);
