"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useConnections } from "./queries";
import { useUi } from "@/stores/ui";

/** Updates the query string without a server round trip. Null removes a key. */
export function useUrlState() {
  const params = useSearchParams();
  const set = useCallback((changes: Record<string, string | null>, push = false) => {
    const next = new URLSearchParams(location.search);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    const url = `${location.pathname}${next.size ? `?${next}` : ""}`;
    if (push) history.pushState(null, "", url);
    else history.replaceState(null, "", url);
  }, []);
  return [params, set] as const;
}

export function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    useCallback((notify) => {
      const media = matchMedia(query);
      media.addEventListener("change", notify);
      return () => media.removeEventListener("change", notify);
    }, [query]),
    () => matchMedia(query).matches,
    () => false,
  );
}
export const useIsPhone = () => useMedia("(max-width: 767px)");

/** The connection in the URL, else the last one used, else the first. */
export function useActiveConnection() {
  const pathname = usePathname();
  const { data: connections, complete } = useConnections();
  const last = useUi((s) => s.lastConnectionId);
  const fromUrl = /^\/db\/([^/]+)/.exec(pathname)?.[1];
  const connection = connections?.find((c) => c.id === fromUrl) ?? (fromUrl ? undefined : (connections?.find((c) => c.id === last) ?? connections?.[0]));
  return { connection, connections: connections ?? [], complete, inWorkspace: Boolean(fromUrl) };
}

export const tableHref = (connectionId: string, tableId: string, extra: Record<string, string> = {}) =>
  `/db/${connectionId}/explorer?${new URLSearchParams({ t: tableId, ...extra })}`;
