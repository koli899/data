"use client";
import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import type { BrowseRequest, BrowseResult, CountResult } from "@/shared/browse";
import type { ConnectionDto, ConnectionReport } from "@/shared/connection";
import type { DatabaseSnapshot } from "@/shared/metadata";
import { useUi } from "@/stores/ui";
import { api } from "./api";
import { useLocal } from "./local/store";

export const keys = {
  connections: ["connections"] as const,
  health: (id: string) => ["health", id] as const,
  snapshot: (id: string) => ["snapshot", id] as const,
  browse: (id: string) => ["browse", id] as const,
};

/** Those the server keeps, then those that only this browser knows. */
export function useConnections(): { data: ConnectionDto[] | undefined; /** False while the ones in this browser are still being looked up. */ complete: boolean } {
  const { data: kept } = useQuery({ queryKey: keys.connections, queryFn: () => api<ConnectionDto[]>("/connections"), staleTime: 60_000 });
  const entries = useLocal((s) => s.entries), owner = useLocal((s) => s.owner), complete = useLocal((s) => s.ready);
  const data = useMemo(() => kept && [...kept, ...entries.filter((e) => e.owner === owner)], [kept, entries, owner]);
  return { data, complete };
}

export function useHealth(id: string | undefined) {
  return useQuery({
    queryKey: keys.health(id ?? ""),
    queryFn: ({ signal }) => api<ConnectionReport>(`/connections/${id}/health`, { signal }),
    enabled: Boolean(id),
    refetchInterval: 30_000,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
}

export function useReconnect() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<ConnectionReport>(`/connections/${id}/health`, { method: "POST" }),
    onSuccess: (report, id) => {
      client.setQueryData(keys.health(id), report);
      if (report.state === "connected") void client.invalidateQueries({ queryKey: keys.snapshot(id) });
      void client.invalidateQueries({ queryKey: keys.connections });
    },
  });
}

export const snapshotQuery = (id: string) =>
  queryOptions({ queryKey: keys.snapshot(id), queryFn: ({ signal }) => api<DatabaseSnapshot>(`/connections/${id}/snapshot`, { signal }), staleTime: 10 * 60_000, gcTime: 30 * 60_000 });

export const useSnapshot = (id: string | undefined) => useQuery({ ...snapshotQuery(id ?? ""), enabled: Boolean(id) });

export function useRefreshSnapshot(id: string) {
  const client = useQueryClient();
  const notify = useUi((s) => s.notify);
  return useMutation({
    mutationFn: () => api<DatabaseSnapshot>(`/connections/${id}/snapshot`, { method: "POST" }),
    onSuccess: (next) => {
      const before = client.getQueryData<DatabaseSnapshot>(keys.snapshot(id));
      client.setQueryData(keys.snapshot(id), next);
      void client.invalidateQueries({ queryKey: keys.browse(id) });
      if (!before) return;
      const had = new Set(before.tables.map((t) => t.id));
      const has = new Set(next.tables.map((t) => t.id));
      const added = [...has].filter((t) => !had.has(t));
      const removed = [...had].filter((t) => !has.has(t));
      if (added.length || removed.length) {
        notify({ tone: "neutral", title: `Schema changed in ${next.database}`, body: [added.length && `Added ${added.join(", ")}`, removed.length && `Removed ${removed.join(", ")}`].filter(Boolean).join(". ") });
      }
    },
  });
}

export const browseQuery = (id: string, spec: BrowseRequest) =>
  queryOptions({
    queryKey: [...keys.browse(id), spec],
    queryFn: ({ signal }) => api<BrowseResult>(`/connections/${id}/browse`, { body: spec, signal }),
    placeholderData: keepPreviousData,
    staleTime: 20_000,
    gcTime: 2 * 60_000,
  });

export const useCount = (id: string, spec: Pick<BrowseRequest, "schema" | "table" | "filters" | "search">) =>
  useQuery({
    queryKey: [...keys.browse(id), "count", spec],
    queryFn: ({ signal }) => api<CountResult>(`/connections/${id}/count`, { body: spec, signal }),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
