"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useTerms } from "@/components/db/terms";
import { Button } from "@/components/ui/button";
import { Tabs } from "@/components/ui/controls";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { formatDuration, formatRelative, plural } from "@/shared/format";
import type { HistoryEntry, SavedQuery } from "@/shared/query";

export const savedKey = (connectionId: string) => ["saved", connectionId] as const;
const row = "focus-inset block w-full px-4 py-2.5 text-left hover:bg-hover";

export function Side({ connectionId, onOpen, tab, onTab }: { connectionId: string; onOpen: (query: { name?: string; sql: string }) => void; tab: "saved" | "history"; onTab: (tab: "saved" | "history") => void }) {
  return (
    <div className="flex h-full flex-col">
      <Tabs aria-label="Queries" className="shrink-0 border-b border-line px-2" value={tab} onValueChange={(v) => onTab(v as "saved" | "history")} items={[{ value: "saved", label: "Saved" }, { value: "history", label: "Recent" }]} />
      <div className="min-h-0 flex-1 overflow-y-auto">{tab === "saved" ? <Saved connectionId={connectionId} onOpen={onOpen} /> : <Recent connectionId={connectionId} onOpen={onOpen} />}</div>
    </div>
  );
}
const Loading = () => <div className="space-y-5 p-4">{["w-3/4", "w-1/2", "w-2/3"].map((w) => <div key={w} className="space-y-2"><Skeleton className={cn("h-3.5", w)} /><Skeleton className="h-3 w-1/3" /></div>)}</div>;
const Snippet = ({ sql }: { sql: string }) => <span className="line-clamp-2 break-all font-mono text-xs leading-4.5 text-ink-2">{sql.replace(/\s+/g, " ").slice(0, 220)}</span>;

function Saved({ connectionId, onOpen }: { connectionId: string; onOpen: (query: { name?: string; sql: string }) => void }) {
  const client = useQueryClient();
  const list = useQuery({ queryKey: savedKey(connectionId), queryFn: () => api<SavedQuery[]>(`/saved-queries?connection=${connectionId}`) });
  const [removing, setRemoving] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api(`/saved-queries/${id}`, { method: "DELETE" }),
    onSuccess: () => { void client.invalidateQueries({ queryKey: savedKey(connectionId) }); toast.success("Saved query deleted"); },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => setRemoving(null),
  });
  if (list.isPending) return <Loading />;
  if (list.isError) return <ErrorState title="Saved queries didn't load" onRetry={() => void list.refetch()}>{errorMessage(list.error)}</ErrorState>;
  if (!list.data.length) return <p className="p-4 text-sm text-ink-2">Nothing saved yet. Use Save above the editor to keep a query.</p>;
  return (
    <ul className="divide-y divide-line">
      {list.data.map((q) => (
        <li key={q.id} className="group relative">
          <button type="button" className={cn(row, "pr-10")} onClick={() => onOpen(q)}><span className="block truncate text-sm font-medium">{q.name}</span><Snippet sql={q.sql} /></button>
          {removing === q.id ? (
            <span className="absolute inset-y-0 right-0 flex items-center gap-1 bg-raised pl-3 pr-2 shadow-[-8px_0_12px_var(--raised)]"><Button size="sm" variant="danger" loading={remove.isPending} onClick={() => remove.mutate(q.id)}>Delete</Button><Button size="sm" variant="ghost" onClick={() => setRemoving(null)}>Keep</Button></span>
          ) : <Button variant="ghost" size="icon-sm" className="absolute right-2 top-2 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100" aria-label={`Delete ${q.name}`} onClick={() => setRemoving(q.id)}><Trash2 /></Button>}
        </li>
      ))}
    </ul>
  );
}

function Recent({ connectionId, onOpen }: { connectionId: string; onOpen: (query: { sql: string }) => void }) {
  const words = useTerms();
  const list = useQuery({ queryKey: ["history", { connection: connectionId, limit: 40 }], queryFn: () => api<HistoryEntry[]>(`/history?connection=${connectionId}&limit=40`) });
  if (list.isPending) return <Loading />;
  if (list.isError) return <ErrorState title="History didn't load" onRetry={() => void list.refetch()}>{errorMessage(list.error)}</ErrorState>;
  if (!list.data.length) return <p className="p-4 text-sm text-ink-2">Queries you run on this connection are listed here.</p>;
  return (
    <ul className="divide-y divide-line">
      {list.data.map((h) => (
        <li key={h.id}>
          <button type="button" className={row} onClick={() => onOpen({ sql: h.sql })}>
            <Snippet sql={h.sql} />
            <span className="tnum mt-1 flex items-center gap-2 text-xs text-ink-3">
              <span className={cn("size-1.5 rounded-full", h.status === "ok" ? "bg-ok" : h.status === "error" ? "bg-danger" : "bg-ink-3")} aria-hidden />
              {h.status === "ok" ? `${plural(h.rowCount ?? 0, words.row, words.rows)}, ${formatDuration(h.durationMs)}` : h.status === "error" ? "Failed" : "Cancelled"}<span className="ml-auto">{formatRelative(h.createdAt)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
