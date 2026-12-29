"use client";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, Search, Table2 } from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { KindGlyph, kindLabel } from "@/components/db/glyphs";
import { SnapshotGate } from "@/components/db/snapshot-gate";
import { Segmented } from "@/components/ui/controls";
import { EmptyState, Skeleton } from "@/components/ui/feedback";
import { Input } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { tableHref, useIsPhone, useUrlState } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { indexSnapshot, linkCounts, schemaColor } from "@/shared/derive";
import { formatBytes, formatCompact, formatNumber, plural } from "@/shared/format";
import { isView, type DatabaseSnapshot, type TableMeta } from "@/shared/metadata";
import { capital, termsFor } from "@/shared/terms";

type Row = { table: TableMeta; links: number };
const COLUMNS: { id: string; label: string; short?: string; value: (r: Row) => number | string; text?: (r: Row) => string }[] = [
  { id: "name", label: "Table", value: (r) => r.table.name.toLowerCase() },
  { id: "rows", label: "Rows", value: (r) => r.table.rowEstimate ?? -1, text: (r) => (r.table.rowEstimate === null ? "–" : formatCompact(r.table.rowEstimate)) },
  { id: "size", label: "Size", value: (r) => r.table.sizeBytes ?? -1, text: (r) => formatBytes(r.table.sizeBytes) },
  { id: "columns", label: "Columns", value: (r) => r.table.columns.length, text: (r) => formatNumber(r.table.columns.length) },
  { id: "indexes", label: "Indexes", value: (r) => r.table.indexes.length, text: (r) => formatNumber(r.table.indexes.length) },
  { id: "links", label: "Relations", value: (r) => r.links, text: (r) => formatNumber(r.links) },
];
const GRID = "grid grid-cols-[minmax(14rem,1.4fr)_minmax(0,1fr)_repeat(5,5.75rem)] items-center gap-x-4 px-4 md:px-6 max-xl:grid-cols-[minmax(12rem,1fr)_repeat(5,5.25rem)]";

export function TablesPage() {
  return (
    <SnapshotGate skeleton={<div className="space-y-4 p-6"><Skeleton className="h-8 w-72" />{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="h-5" />)}</div>}>
      {(snapshot, connection) => <Tables snapshot={snapshot} connectionId={connection.id} />}
    </SnapshotGate>
  );
}

function Tables({ snapshot, connectionId }: { snapshot: DatabaseSnapshot; connectionId: string }) {
  const words = termsFor(snapshot.engine);
  const label = (c: (typeof COLUMNS)[number]) => ({ name: capital(words.table), rows: capital(words.rows), columns: capital(words.columns) })[c.id] ?? c.label;
  const [params, setParams] = useUrlState();
  const router = useRouter();
  const phone = useIsPhone();
  const [query, setQuery] = useState("");
  const text = useDeferredValue(query.trim().toLowerCase());
  const { schemaOrder } = indexSnapshot(snapshot);
  const schema = snapshot.schemas.some((s) => s.name === params.get("schema")) ? params.get("schema")! : "all";
  const kind = params.get("kind") === "tables" ? "tables" : params.get("kind") === "views" ? "views" : "all";
  const [sortId, direction] = (params.get("sort") ?? "name.asc").split(".");
  const sort = COLUMNS.find((c) => c.id === sortId) ?? COLUMNS[0];

  const rows = useMemo(() => {
    const list = snapshot.tables
      .filter((t) => (schema === "all" || t.schema === schema) && (kind === "all" || isView(t.kind) === (kind === "views")) && (!text || t.id.toLowerCase().includes(text) || t.comment?.toLowerCase().includes(text)))
      .map((table): Row => { const n = linkCounts(snapshot, table.id); return { table, links: n.in + n.out }; });
    const sign = direction === "desc" ? -1 : 1;
    return list.sort((a, b) => { const x = sort.value(a), y = sort.value(b); return x < y ? -sign : x > y ? sign : a.table.id.localeCompare(b.table.id); });
  }, [snapshot, schema, kind, text, sort, direction]);

  const scroller = useRef<HTMLDivElement>(null);
  const height = phone ? 60 : 40;
  // eslint-disable-next-line react-hooks/incompatible-library -- the virtualizer is meant to re-render here
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => height, overscan: 12 });
  const sortBy = (id: string) => {
    const next = sort.id === id ? (direction === "desc" ? "asc" : "desc") : id === "name" ? "asc" : "desc";
    setParams({ sort: id === "name" && next === "asc" ? null : `${id}.${next}` });
  };
  const Arrow = direction === "desc" ? ArrowDown : ArrowUp;

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-3 md:px-6">
        <h1 className="mr-3 text-base font-semibold">{capital(words.tables)}</h1>
        <div className="relative w-full sm:w-64"><Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" /><Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by name or comment" aria-label={`Filter ${words.tables}`} className="pl-8" /></div>
        {snapshot.schemas.length > 1 && <Select className="w-40" aria-label="Schema" value={schema} onValueChange={(v) => setParams({ schema: v === "all" ? null : v })} options={[{ value: "all", label: "All schemas" }, ...snapshot.schemas.map((s) => ({ value: s.name, label: s.name }))]} />}
        <Segmented aria-label="Kind" value={kind} onValueChange={(v) => setParams({ kind: v === "all" ? null : v })} items={[{ value: "all", label: "All" }, { value: "tables", label: capital(words.tables) }, { value: "views", label: "Views" }]} />
        <p role="status" className="tnum ml-auto text-xs text-ink-3 max-sm:hidden">{plural(rows.length, "result")}</p>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto border-t border-line" role="table" aria-label={capital(words.tables)} aria-rowcount={rows.length + 1}>
        <div role="rowgroup" className="sticky top-0 z-10 hidden min-w-[48rem] border-b border-line-strong bg-canvas md:block">
          <div role="row" className={cn(GRID, "h-9 text-xs font-medium text-ink-2")}>
            {COLUMNS.map((c, i) => (
              <div key={c.id} role="columnheader" aria-sort={sort.id === c.id ? (direction === "desc" ? "descending" : "ascending") : undefined} className={cn("contents")}>
                <button type="button" onClick={() => sortBy(c.id)} className={cn("focus-inset flex h-full items-center gap-1 rounded hover:text-ink", i > 0 && "justify-end", sort.id === c.id && "text-ink")}>{label(c)}{sort.id === c.id && <Arrow className="size-3" />}</button>
                {i === 0 && <span className="max-xl:hidden">Comment</span>}
              </div>
            ))}
          </div>
        </div>
        {rows.length ? (
          <div role="rowgroup" className="relative md:min-w-[48rem]" style={{ height: virtual.getTotalSize() }}>
            {virtual.getVirtualItems().map((item) => {
              const row = rows[item.index], t = row.table;
              const href = tableHref(connectionId, t.id);
              const style = { height, transform: `translateY(${item.start}px)` };
              const name = <span className="flex min-w-0 items-center gap-2.5"><span className="size-2 shrink-0 rounded-[2px]" style={{ background: schemaColor(schemaOrder, t.schema) }} title={t.schema} /><KindGlyph kind={t.kind} /><Link href={href} className="truncate rounded-sm font-medium hover:underline"><span className="font-normal text-ink-3">{t.schema}.</span>{t.name}</Link></span>;
              if (phone) return (
                <Link key={t.id} href={href} role="row" style={style} className="focus-inset absolute inset-x-0 top-0 flex flex-col justify-center border-b border-line px-4 active:bg-hover">
                  <span className="flex items-center gap-2.5 text-sm font-medium"><span className="size-2 shrink-0 rounded-[2px]" style={{ background: schemaColor(schemaOrder, t.schema) }} /><span className="truncate">{t.name}</span><span className="tnum ml-auto text-xs font-normal text-ink-2">{t.rowEstimate === null ? kindLabel(t.kind, snapshot.engine) : `${formatCompact(t.rowEstimate)} ${words.rows}`}</span></span>
                  <span className="pl-[1.125rem] text-xs text-ink-3">{[t.schema, plural(t.columns.length, words.column), t.sizeBytes !== null && formatBytes(t.sizeBytes)].filter(Boolean).join(", ")}</span>
                </Link>
              );
              return (
                <div key={t.id} role="row" style={style} onClick={(e) => { if (!(e.target as HTMLElement).closest("a") && !getSelection()?.toString()) router.push(href); }} className={cn(GRID, "absolute inset-x-0 top-0 cursor-pointer border-b border-line/70 text-sm hover:bg-hover")}>
                  <div role="cell" className="min-w-0">{name}</div>
                  <div role="cell" className="truncate text-xs text-ink-2 max-xl:hidden" title={t.comment ?? undefined}>{t.comment}</div>
                  {COLUMNS.slice(1).map((c) => <div key={c.id} role="cell" className="tnum text-right text-ink-2">{c.text!(row)}</div>)}
                </div>
              );
            })}
          </div>
        ) : <EmptyState icon={<Table2 />} title={snapshot.tables.length ? `No ${words.table} matches` : `This database has no ${words.tables}`}>{snapshot.tables.length ? "Try a shorter name, or clear the filters." : "Create one, then refresh the schema."}</EmptyState>}
      </div>
    </div>
  );
}
