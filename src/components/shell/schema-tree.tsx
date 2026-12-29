"use client";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronRight, Search, X } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { KindGlyph } from "@/components/db/glyphs";
import { useTerms } from "@/components/db/terms";
import { Skeleton } from "@/components/ui/feedback";
import { tableHref } from "@/lib/hooks";
import { useSnapshot } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { indexSnapshot, schemaColor } from "@/shared/derive";
import { formatCompact } from "@/shared/format";
import type { TableMeta } from "@/shared/metadata";
import { capital, type Terms } from "@/shared/terms";

type Node = { type: "schema"; name: string; count: number; open: boolean } | { type: "table"; table: TableMeta };

/** MongoDB has nothing between a database and its collections. */
export const treeLabel = (words: Terms) => (words.schema === "schema" ? "Schemas" : capital(words.tables));

/** Schemas and their tables. Virtualised: thousands of tables scroll as fast as ten. */
export function SchemaTree({ connectionId, onNavigate, className, rowHeight = 28 }: { connectionId: string; onNavigate?: () => void; className?: string; rowHeight?: number }) {
  const { data: snapshot, isPending, isError } = useSnapshot(connectionId);
  const words = useTerms();
  const selected = useSearchParams().get("t");
  const [filter, setFilter] = useState("");
  const query = useDeferredValue(filter.trim().toLowerCase());
  // Small databases open fully; large ones start closed so the list stays scannable.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const scroller = useRef<HTMLDivElement>(null);

  const nodes = useMemo(() => {
    if (!snapshot) return [];
    const openByDefault = snapshot.tables.length <= 80;
    const bySchema = Map.groupBy(snapshot.tables, (t) => t.schema);
    return snapshot.schemas.flatMap(({ name }): Node[] => {
      const tables = (bySchema.get(name) ?? []).filter((t) => !query || t.id.toLowerCase().includes(query));
      if (query && !tables.length) return [];
      const open = query ? true : (toggled[name] ?? openByDefault);
      return [{ type: "schema", name, count: tables.length, open }, ...(open ? tables.map((table): Node => ({ type: "table", table })) : [])];
    });
  }, [snapshot, query, toggled]);

  // eslint-disable-next-line react-hooks/incompatible-library -- the virtualizer is meant to re-render here
  const virtual = useVirtualizer({ count: nodes.length, getScrollElement: () => scroller.current, estimateSize: () => rowHeight, overscan: 12 });

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", className)}>
      <div className="relative mx-2 mb-1">
        <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" />
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setFilter("")}
          placeholder={`Filter ${words.tables}`}
          aria-label={`Filter ${words.tables}`}
          className="h-7 w-full rounded-md bg-hover pl-7 pr-7 text-xs outline-none placeholder:text-ink-3 focus:bg-raised focus:ring-1 focus:ring-line-strong pointer-coarse:h-10"
        />
        {filter && (
          <button type="button" onClick={() => setFilter("")} aria-label="Clear filter" className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink-3 hover:text-ink">
            <X className="size-3.5" />
          </button>
        )}
      </div>
      {isPending && <div className="space-y-2 px-3 py-2">{["w-3/4", "w-1/2", "w-4/5", "w-3/5", "w-2/5", "w-2/3"].map((w) => <Skeleton key={w} className={cn("h-3.5", w)} />)}</div>}
      {isError && <p className="px-3 py-2 text-xs text-ink-3">The schema couldn&apos;t be loaded.</p>}
      {snapshot && !nodes.length && <p className="px-3 py-2 text-xs text-ink-3">{query ? `No ${words.table} matches “${filter}”.` : `This database has no ${words.tables}.`}</p>}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-3">
        <nav aria-label={treeLabel(words)} className="relative" style={{ height: virtual.getTotalSize() }}>
          {virtual.getVirtualItems().map((item) => {
            const node = nodes[item.index];
            const style = { height: rowHeight, transform: `translateY(${item.start}px)` };
            if (node.type === "schema") {
              return (
                <button
                  key={`s:${node.name}`}
                  type="button"
                  aria-expanded={node.open}
                  onClick={() => setToggled((t) => ({ ...t, [node.name]: !node.open }))}
                  style={style}
                  className="focus-inset absolute inset-x-0 top-0 flex items-center gap-1.5 rounded-md px-1.5 text-xs font-medium text-ink-2 hover:bg-hover hover:text-ink"
                >
                  <ChevronRight className={cn("size-3 shrink-0 text-ink-3 transition-transform duration-150", node.open && "rotate-90")} />
                  <span className="size-2 shrink-0 rounded-[2px]" style={{ background: schemaColor(indexSnapshot(snapshot!).schemaOrder, node.name) }} />
                  <span className="truncate">{node.name}</span>
                  <span className="tnum ml-auto text-2xs font-normal text-ink-3">{node.count}</span>
                </button>
              );
            }
            const { table } = node;
            const active = table.id === selected;
            return (
              <Link
                key={table.id}
                href={tableHref(connectionId, table.id)}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                style={style}
                className={cn("focus-inset absolute inset-x-0 top-0 flex items-center gap-1.5 rounded-md pl-6 pr-1.5 text-xs text-ink-2 hover:bg-hover hover:text-ink", active && "bg-active font-medium text-ink")}
              >
                <KindGlyph kind={table.kind} />
                <span className="truncate">{table.name}</span>
                {table.rowEstimate !== null && <span className="tnum ml-auto shrink-0 pl-2 text-2xs font-normal text-ink-3">{formatCompact(table.rowEstimate)}</span>}
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
