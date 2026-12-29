"use client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, History, Pencil, Search, SquareTerminal, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Page } from "@/components/shell/page";
import { SqlCode } from "@/components/db/sql-code";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/controls";
import { Confirm } from "@/components/ui/dialog";
import { Badge, CopyButton, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Input } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { api, errorMessage } from "@/lib/api";
import { useDebounced } from "@/lib/hooks";
import { useConnections } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { formatDuration, formatRelative, plural } from "@/shared/format";
import type { ConnectionDto } from "@/shared/connection";
import type { HistoryEntry } from "@/shared/query";
import { termsFor } from "@/shared/terms";

const LIMIT = 200;
const heading = (iso: string) => {
  const day = new Date(iso), today = new Date();
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(day.toDateString()).getTime()) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : day.toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long", ...(day.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
};

export function HistoryPage() {
  const client = useQueryClient();
  const { data: connections = [] } = useConnections();
  const [text, setText] = useState("");
  const search = useDebounced(text.trim(), 250);
  const [status, setStatus] = useState<"all" | "ok" | "error">("all");
  const [connection, setConnection] = useState("all");
  const [clearing, setClearing] = useState(false);
  const filter = { search, status: status === "all" ? "" : status, connection: connection === "all" ? "" : connection, limit: String(LIMIT) };
  const list = useQuery({ queryKey: ["history", filter], queryFn: ({ signal }) => api<HistoryEntry[]>(`/history?${new URLSearchParams(filter)}`, { signal }), placeholderData: keepPreviousData });
  const clear = useMutation({
    mutationFn: () => api<{ deleted: number }>(`/history${connection === "all" ? "" : `?connection=${connection}`}`, { method: "DELETE" }),
    onSuccess: ({ deleted }) => { void client.invalidateQueries({ queryKey: ["history"] }); toast.success(`${plural(deleted, "query", "queries")} removed`); },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => setClearing(false),
  });
  const filtered = Boolean(search) || status !== "all" || connection !== "all";
  const groups = [...Map.groupBy(list.data ?? [], (h) => heading(h.createdAt))];
  const name = connections.find((c) => c.id === connection)?.name;
  return (
    <Page title="Query History" description="Everything run from the playground, newest first." className="max-w-4xl"
      actions={<Button variant="ghost" size="sm" disabled={!list.data?.length} onClick={() => setClearing(true)}><Trash2 /> Clear history</Button>}>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-56"><Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" /><Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search queries" aria-label="Search queries" className="pl-8" /></div>
        <Select className="w-44" aria-label="Connection" value={connection} onValueChange={setConnection} options={[{ value: "all", label: "All connections" }, ...connections.map((c) => ({ value: c.id, label: c.name }))]} />
        <Segmented aria-label="Outcome" value={status} onValueChange={setStatus} items={[{ value: "all", label: "All" }, { value: "ok", label: "Succeeded" }, { value: "error", label: "Failed" }]} />
      </div>
      {list.isPending ? <div className="space-y-6">{["w-3/4", "w-1/2", "w-2/3", "w-3/5"].map((w) => <div key={w} className="space-y-2"><Skeleton className={cn("h-4", w)} /><Skeleton className="h-3 w-40" /></div>)}</div>
        : list.isError ? <ErrorState title="History didn't load" onRetry={() => void list.refetch()}>{errorMessage(list.error)}</ErrorState>
        : !list.data.length ? <EmptyState icon={<History />} title={filtered ? "No query matches" : "No queries yet"}>{filtered ? "Try other words, or clear the filters." : "Run something in the playground and it will be listed here."}</EmptyState>
        : <div className={cn("space-y-8 transition-opacity", list.isPlaceholderData && "opacity-60")}>
            {groups.map(([day, entries]) => (
              <section key={day}><h2 className="mb-1 text-xs font-medium text-ink-3">{day}</h2><ul className="divide-y divide-line border-y border-line">{entries.map((h) => <Entry key={h.id} entry={h} connection={connections.find((c) => c.id === h.connectionId)} />)}</ul></section>
            ))}
            {list.data.length === LIMIT && <p className="text-center text-xs text-ink-3">Showing the latest {LIMIT}. Search to find older ones.</p>}
          </div>}
      <Confirm open={clearing} onOpenChange={setClearing} danger loading={clear.isPending} title={name ? `Clear history for ${name}?` : "Clear all query history?"} description="Saved queries are kept. This can't be undone." confirmLabel="Clear history" onConfirm={() => clear.mutate()} />
    </Page>
  );
}

function Entry({ entry: h, connection }: { entry: HistoryEntry; connection: ConnectionDto | undefined }) {
  const words = termsFor(connection?.engine), sql = words.query === "SQL";
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="focus-inset flex w-full items-start gap-3 px-1 py-3 text-left hover:bg-hover">
        <ChevronRight className={cn("mt-0.5 size-4 shrink-0 text-ink-3 transition-transform", open && "rotate-90")} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-mono text-xs leading-5">{h.sql.replace(/\s+/g, " ")}</span>
          <span className="tnum mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-ink-3">
            <span className={cn("flex items-center gap-1.5", h.status === "error" && "text-danger")}><span aria-hidden className={cn("size-1.5 rounded-full", h.status === "ok" ? "bg-ok" : h.status === "error" ? "bg-danger" : "bg-ink-3")} />{h.status === "ok" ? (h.rowCount === null ? "Done" : plural(h.rowCount, words.row)) : h.status === "error" ? "Failed" : "Cancelled"}</span>
            <span>{formatDuration(h.durationMs)}</span><span className="truncate">{h.connectionName}</span><span title={new Date(h.createdAt).toLocaleString()}>{formatRelative(h.createdAt)}</span>
          </span>
        </span>
        {h.mode === "write" && <Badge tone="warn"><Pencil /> Write</Badge>}
      </button>
      {open && (
        <div className="pb-4 pl-8 pr-1 duration-200 animate-in fade-in-0 slide-in-from-top-1">
          {h.error && <p className="mb-2 text-sm text-danger">{h.error}</p>}
          <SqlCode sql={h.sql} className="max-h-80 rounded-lg border border-line bg-canvas p-3.5" />
          <div className="mt-2 flex gap-2">
            {connection ? <Button asChild size="sm"><Link href={`/db/${h.connectionId}/sql?${new URLSearchParams({ new: "1", sql: h.sql })}`}><SquareTerminal /> Open in {sql ? "SQL Playground" : "Playground"}</Link></Button> : <span className="self-center text-xs text-ink-3">This connection was deleted.</span>}
            <CopyButton value={h.sql} label={connection && !sql ? "Copy query" : "Copy SQL"} showLabel />
          </div>
        </div>
      )}
    </li>
  );
}
