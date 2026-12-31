import { create } from "zustand";
import { persist } from "zustand/middleware";
import { uuid } from "@/shared/id";

export type Notice = { id: string; tone: "ok" | "warn" | "danger" | "neutral"; title: string; body?: string; at: string; read: boolean };

type UiState = {
  sidebarCollapsed: boolean;
  lastConnectionId: string | null;
  /** connection id -> recently opened table ids */
  recentTables: Record<string, string[]>;
  notices: Notice[];
  paletteOpen: boolean;
  navOpen: boolean;
  toggleSidebar: () => void;
  setConnection: (id: string | null) => void;
  touchTable: (connectionId: string, tableId: string) => void;
  notify: (notice: Pick<Notice, "tone" | "title" | "body">) => void;
  markRead: () => void;
  clearNotices: () => void;
  setPalette: (open: boolean) => void;
  setNav: (open: boolean) => void;
};

/** Interface preferences only. Nothing here is a secret: it is kept in localStorage. */
export const useUi = create<UiState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      lastConnectionId: null,
      recentTables: {},
      notices: [],
      paletteOpen: false,
      navOpen: false,
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setConnection: (id) => set({ lastConnectionId: id }),
      touchTable: (connectionId, tableId) =>
        set((s) => ({
          recentTables: { ...s.recentTables, [connectionId]: [tableId, ...(s.recentTables[connectionId] ?? []).filter((t) => t !== tableId)].slice(0, 8) },
        })),
      notify: (notice) =>
        set((s) => ({ notices: [{ ...notice, id: uuid(), at: new Date().toISOString(), read: false }, ...s.notices].slice(0, 40) })),
      markRead: () => set((s) => ({ notices: s.notices.map((n) => ({ ...n, read: true })) })),
      clearNotices: () => set({ notices: [] }),
      setPalette: (paletteOpen) => set({ paletteOpen }),
      setNav: (navOpen) => set({ navOpen }),
    }),
    {
      name: "quarry-ui",
      // Rehydrated after mount so server and client render the same first frame.
      skipHydration: true,
      partialize: ({ sidebarCollapsed, lastConnectionId, recentTables, notices }) => ({ sidebarCollapsed, lastConnectionId, recentTables, notices }),
    },
  ),
);
