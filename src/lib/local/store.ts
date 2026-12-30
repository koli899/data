import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ConnectionDto } from "@/shared/connection";
import { newCode, type LocalKind } from "@/shared/local";

/** Whoever uses this browser next may have another account, so each entry belongs to one. */
export type LocalConnection = ConnectionDto & { local: LocalKind; owner: string };

type LocalState = {
  /** The account that is signed in. */
  owner: string | null;
  /** False until what was kept from last time has been read. */
  ready: boolean;
  entries: LocalConnection[];
  /** account -> the code its helper is started with */
  codes: Record<string, string>;
  begin: (owner: string) => void;
  put: (entry: ConnectionDto & { local: LocalKind }) => ConnectionDto;
  drop: (id: string) => void;
};

/** Databases that only this browser knows. No password is ever in here: the helper keeps those. */
export const useLocal = create<LocalState>()(
  persist(
    (set, get) => ({
      owner: null, ready: false, entries: [], codes: {},
      begin: (owner) => set((s) => ({ owner, ready: true, codes: s.codes[owner] ? s.codes : { ...s.codes, [owner]: newCode() } })),
      put: (entry) => {
        const owner = get().owner ?? "";
        const next = { ...entry, owner };
        set((s) => ({ entries: s.entries.some((e) => e.id === entry.id) ? s.entries.map((e) => (e.id === entry.id ? next : e)) : [...s.entries, next] }));
        return next;
      },
      drop: (id) => set((s) => ({ entries: s.entries.filter((e) => e.id !== id) })),
    }),
    { name: "quarry-local", skipHydration: true, partialize: ({ entries, codes }) => ({ entries, codes }) },
  ),
);

export const ownEntry = (id: string) => {
  const { entries, owner } = useLocal.getState();
  return entries.find((e) => e.id === id && e.owner === owner);
};
