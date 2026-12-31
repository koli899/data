"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Code, Columns3, Copy, Download, RefreshCw, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { SqlCode } from "@/components/db/sql-code";
import { useTerms } from "@/components/db/terms";
import { DataGrid, type GridColumn, type Selection } from "@/components/grid/data-grid";
import { Button } from "@/components/ui/button";
import { CopyButton, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Menu, MenuCheckItem, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, Popover, PopoverContent, PopoverTrigger } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { errorMessage } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { downloadBlob, safeName } from "@/lib/download";
import { useDebounced, useIsPhone, useUrlState } from "@/lib/hooks";
import { exportHere } from "@/lib/local/router";
import { browseQuery, keys, useCount } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { filterSchema, PAGE_SIZES, sortSchema, type BrowseRequest, type ExportSpec, type Filter, type Sort } from "@/shared/browse";
import { indexSnapshot } from "@/shared/derive";
import { formatDuration, formatNumber } from "@/shared/format";
import { isLocalId } from "@/shared/local";
import type { DatabaseSnapshot, TableMeta } from "@/shared/metadata";
import { toCsv, toJson } from "@/shared/serialize";
import { capital } from "@/shared/terms";
import { EMPTY_LAYOUT, useGridLayouts } from "@/stores/grid";
import { FilterBar } from "./filters";
import { Inspector, referenceOf, rowKey, type Inspect } from "./inspector";

/** The URL is user input too. Anything malformed is ignored. */
function parseList<T>(schema: z.ZodType<T>, text: string | null): T[] {
  if (!text) return [];
  try {
    return z.array(schema).parse(JSON.parse(text));
  } catch {
    return [];
  }
}

export function Records({ connectionId, snapshot, table }: { connectionId: string; snapshot: DatabaseSnapshot; table: TableMeta }) {
  const client = useQueryClient();
  const phone = useIsPhone();
  const [params, setParams] = useUrlState();
  const words = useTerms(), mongo = snapshot.engine === "mongodb";
  // A MongoDB document can have fields that no sampled one had, and the server checks every name anyway.
  const columnsKnown = useMemo(() => ({ has: (name: string) => mongo || table.columns.some((c) => c.name === name) }), [table, mongo]);
  const f = params.get("f"), s = params.get("s");
  const filters = useMemo(() => parseList<Filter>(filterSchema, f).filter((x) => columnsKnown.has(x.column)), [f, columnsKnown]);
  const sort = useMemo(() => parseList<Sort>(sortSchema, s).filter((x) => columnsKnown.has(x.column)), [s, columnsKnown]);
  const page = Math.max(0, (Number(params.get("p")) || 1) - 1);
  const pageSize = PAGE_SIZES.find((n) => n === Number(params.get("n"))) ?? 100;

  const [searchText, setSearchText] = useState(params.get("q") ?? "");
  const search = useDebounced(searchText.trim(), 300);
  const [draft, setDraft] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>({});
  const [stack, setStack] = useState<Inspect[]>([]);
  const layoutKey = `${connectionId}:${table.id}`;
  const layout = useGridLayouts((x) => x.layouts[layoutKey]) ?? EMPTY_LAYOUT;
  const setLayout = useGridLayouts((x) => x.setLayout);

  const lastSearch = useRef(search);
  useEffect(() => {
    if (lastSearch.current === search) return;
    lastSearch.current = search;
    setParams({ q: search || null, p: null });
  }, [search, setParams]);

  // Remember where each page ended, so Next seeks by key instead of counting through an offset.
  const scope = JSON.stringify([table.id, filters, search, pageSize]);
  const [cursors, setCursors] = useState<{ scope: string; ends: Record<number, string[]> }>({ scope, ends: {} });
  const ends = cursors.scope === scope ? cursors.ends : {};
  const specFor = useCallback((n: number, after?: string[]): BrowseRequest => ({
    schema: table.schema, table: table.name, filters, search, sort, page: n, pageSize, ...(after && !sort.length ? { after } : {}),
  }), [table, filters, search, sort, pageSize]);
  const query = useQuery(browseQuery(connectionId, specFor(page, ends[page - 1])));
  const count = useCount(connectionId, { schema: table.schema, table: table.name, filters, search });
  const { data } = query;

  const end = useMemo(() => {
    if (!data || query.isPlaceholderData || !data.rows.length || sort.length || !table.primaryKey.length) return null;
    const key = rowKey(table, data.columns, data.rows.at(-1)!);
    return key && table.primaryKey.map((k) => key[k]);
  }, [data, query.isPlaceholderData, sort.length, table]);
  if (end && ends[page]?.join() !== end.join()) setCursors({ scope, ends: { ...ends, [page]: end } });
  useEffect(() => {
    if (end && data?.hasMore) void client.prefetchQuery(browseQuery(connectionId, specFor(page + 1, end)));
  }, [end, data, page, client, connectionId, specFor]);
  // A selection belongs to the rows it was made on.
  const [selectedFrom, setSelectedFrom] = useState(data);
  if (selectedFrom !== data) { setSelectedFrom(data); setSelection({}); }

  const { foreignKeys } = indexSnapshot(snapshot);
  const fks = foreignKeys.get(table.id);
  // In MongoDB the documents on the page decide which columns there are. Everywhere else it's the table.
  const found = mongo ? data?.columns : undefined;
  const columns = useMemo<GridColumn[]>(() => {
    const known = new Map(table.columns.map((c) => [c.name, c]));
    return (found ?? table.columns.filter((c) => !c.nested)).map((c) => ({
      id: c.name, name: c.name, type: c.type, family: c.family, note: known.get(c.name)?.comment ?? undefined,
      // A list of references has no single place to go to. Those open from the document itself.
      key: table.primaryKey.includes(c.name) ? "primary" : fks?.has(c.name) && !known.get(c.name)?.lists ? "foreign" : undefined,
    }));
  }, [table, fks, found]);

  const onSort = (column: string, direction: "asc" | "desc" | null, additive: boolean) => {
    const rest = additive ? sort.filter((x) => x.column !== column) : [];
    const next = direction ? [...rest, { column, desc: direction === "desc" }] : rest;
    setParams({ s: next.length ? JSON.stringify(next) : null, p: null });
  };
  const setFilters = (next: Filter[]) => setParams({ f: next.length ? JSON.stringify(next) : null, p: null });
  const clearAll = () => { setSearchText(""); setParams({ f: null, q: null, p: null }); };
  const go = (n: number) => setParams({ p: n > 0 ? String(n + 1) : null });

  const cut = useMemo(() => new Set(data?.truncated), [data]);
  const openRow = (r: number) => {
    const row = data!.rows[r];
    setStack([{ kind: "row", tableId: table.id, columns: data!.columns, row, key: rowKey(table, data!.columns, row), partial: row.some((_, c) => cut.has(`${r}:${c}`)) }]);
  };
  const openCell = (r: number, c: number) => {
    if (phone) return openRow(r);
    const row = data!.rows[r];
    setStack([{ kind: "cell", tableId: table.id, column: data!.columns[c], value: row[c], truncated: cut.has(`${r}:${c}`), key: rowKey(table, data!.columns, row) }]);
  };
  const follow = (r: number, c: number) => {
    const target = referenceOf(fks!.get(data!.columns[c].name)!, data!.columns, data!.rows[r]);
    if (target) setStack([target]);
  };

  const filtered = filters.length > 0 || search !== "";
  const total = count.data?.count ?? null;
  const from = page * pageSize + 1;
  const to = page * pageSize + (data?.rows.length ?? 0);
  const lastPage = total !== null && count.data?.exact ? Math.max(0, Math.ceil(total / pageSize) - 1) : null;
  const picked = Object.keys(selection).map(Number).sort((a, b) => a - b);

  const exportSpec = (format: "csv" | "json"): ExportSpec => {
    const visible = columns.map((c) => c.id).filter((id) => !layout.hidden.includes(id));
    const ordered = [...layout.order.filter((id) => visible.includes(id)), ...visible.filter((id) => !layout.order.includes(id))];
    return { schema: table.schema, table: table.name, filters, search, sort, format, columns: ordered };
  };
  const startExport = (format: "csv" | "json") => {
    if (isLocalId(connectionId)) {
      const name = `${safeName(`${table.schema}.${table.name}`)}.${format}`;
      toast.promise(exportHere(connectionId, exportSpec(format)).then((file) => downloadBlob(name, file)), { loading: `Exporting as ${format.toUpperCase()}…`, success: `${name} is in your downloads`, error: errorMessage });
      return;
    }
    const a = Object.assign(document.createElement("a"), { href: `/api/connections/${connectionId}/export?spec=${encodeURIComponent(JSON.stringify(exportSpec(format)))}`, download: "" });
    a.click();
    toast.success(`Exporting ${filtered ? `matching ${words.rows}` : `the ${words.table}`} as ${format.toUpperCase()}`, { description: "The file streams to your downloads folder." });
  };
  const copyRows = (format: "csv" | "json") => {
    const rows = picked.map((i) => data!.rows[i]);
    copyText(format === "csv" ? toCsv(data!.columns, rows) : toJson(data!.columns, rows))
      .then(() => toast.success(`${rows.length} ${rows.length === 1 ? words.row : words.rows} copied as ${format.toUpperCase()}`), () => toast.error("The browser blocked copying"));
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-1.5 border-b border-line px-2 py-1.5 md:px-3">
        <div className="relative w-full sm:w-52">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" />
          <input value={searchText} onChange={(e) => setSearchText(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setSearchText("")} placeholder={`Search all ${words.columns}`} aria-label={`Search all ${words.columns}`}
            className="h-7 w-full rounded-md bg-hover pl-7 pr-7 text-xs outline-none placeholder:text-ink-3 focus:bg-raised focus:ring-1 focus:ring-line-strong pointer-coarse:h-10" />
          {searchText && <button type="button" aria-label="Clear search" onClick={() => setSearchText("")} className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-ink-3 hover:text-ink"><X className="size-3.5" /></button>}
        </div>
        <FilterBar engine={snapshot.engine} table={table} filters={filters} onChange={setFilters} draft={draft} onDraft={setDraft} />
        <div className="ml-auto flex items-center gap-0.5">
          {picked.length > 0 && (
            <Menu>
              <MenuTrigger asChild><Button size="sm" className="mr-1"><Copy /> <span className="tnum">{picked.length} selected</span></Button></MenuTrigger>
              <MenuContent align="end">
                <MenuItem onSelect={() => copyRows("csv")}>Copy as CSV</MenuItem>
                <MenuItem onSelect={() => copyRows("json")}>Copy as JSON</MenuItem>
                <MenuSeparator />
                <MenuItem onSelect={() => setSelection({})}>Clear selection</MenuItem>
              </MenuContent>
            </Menu>
          )}
          <Tooltip label={`Reload ${words.rows}`}>
            <Button variant="ghost" size="icon-sm" aria-label={`Reload ${words.rows}`} onClick={() => void client.invalidateQueries({ queryKey: keys.browse(connectionId) })}><RefreshCw className={cn(query.isFetching && "animate-spin")} /></Button>
          </Tooltip>
          <Menu>
            <Tooltip label={capital(words.columns)}><MenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Choose ${words.columns}`} className="relative"><Columns3 />{layout.hidden.length > 0 && <span className="absolute right-1 top-1 size-1.5 rounded-full bg-verdigris" />}</Button></MenuTrigger></Tooltip>
            <MenuContent align="end" className="max-h-96 w-60">
              <MenuLabel>Shown {words.columns}</MenuLabel>
              {columns.map((c) => {
                const on = !layout.hidden.includes(c.id);
                return <MenuCheckItem key={c.id} checked={on} disabled={on && layout.hidden.length === columns.length - 1} onCheckedChange={() => setLayout(layoutKey, { ...layout, hidden: on ? [...layout.hidden, c.id] : layout.hidden.filter((h) => h !== c.id) })}><span className="truncate">{c.name}</span></MenuCheckItem>;
              })}
              <MenuSeparator />
              <MenuItem onSelect={() => setLayout(layoutKey, EMPTY_LAYOUT)}>Reset layout</MenuItem>
            </MenuContent>
          </Menu>
          {data && (
            <Popover>
              <Tooltip label={`View as ${words.query}`}><PopoverTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`View as ${words.query}`}><Code /></Button></PopoverTrigger></Tooltip>
              <PopoverContent align="end" className="w-[min(28rem,calc(100vw-1rem))]">
                <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-medium">This view as {mongo ? "a query" : "SQL"}</h3><CopyButton value={data.sql} showLabel /></div>
                <SqlCode sql={data.sql} className="max-h-64 rounded-md bg-canvas p-3" />
              </PopoverContent>
            </Popover>
          )}
          <Menu>
            <Tooltip label="Export"><MenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="Export"><Download /></Button></MenuTrigger></Tooltip>
            <MenuContent align="end" className="w-64">
              <MenuLabel>{filtered ? `Exports every matching ${words.row}` : `Exports the whole ${words.table}`}, up to 1 million</MenuLabel>
              <MenuItem onSelect={() => startExport("csv")}>Export as CSV</MenuItem>
              <MenuItem onSelect={() => startExport("json")}>Export as JSON</MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </div>

      <div className="min-h-0 flex-1 [container-type:inline-size]">
        {query.isError && !data ? (
          <ErrorState className="h-full" title={`These ${words.rows} couldn't be loaded`} onRetry={() => void query.refetch()} retrying={query.isFetching} action={filtered && <Button onClick={clearAll}>Clear filters</Button>}>{errorMessage(query.error)}</ErrorState>
        ) : !data ? <GridSkeleton /> : (
          <div className="flex h-full flex-col">
            {query.isError && <p role="alert" className="flex items-center gap-2 border-b border-line bg-danger-soft px-4 py-2 text-xs text-danger">{errorMessage(query.error)} <button type="button" onClick={clearAll} className="font-medium underline underline-offset-2">Clear filters</button></p>}
            <div className="min-h-0 flex-1">
              <DataGrid
                label={`${capital(words.rows)} in ${table.id}`} columns={columns} rows={data.rows} firstRow={from} stale={query.isPlaceholderData || query.isError}
                sort={sort} onSort={onSort} onFilter={setDraft} layout={layout} onLayout={(l) => setLayout(layoutKey, l)}
                selection={phone ? undefined : selection} onSelection={phone ? undefined : setSelection} onOpenCell={openCell} onOpenRow={openRow} onFollow={follow}
                empty={filtered
                  ? <EmptyState icon={<Search />} title={`No ${words.rows} match`} action={<Button onClick={clearAll}>Clear search and filters</Button>}>Try a broader search or remove a filter.</EmptyState>
                  : page > 0 ? <EmptyState title={`No ${words.rows} on this page`} action={<Button onClick={() => go(0)}>Go to the first page</Button>} />
                  : <EmptyState title={`This ${words.table} is empty`}>{capital(words.rows)} appear here as soon as something writes them.</EmptyState>}
              />
            </div>
          </div>
        )}
      </div>

      <div className="flex h-10 shrink-0 items-center gap-2 border-t border-line bg-canvas px-2 text-xs text-ink-2 md:px-3">
        <p className="tnum min-w-0 truncate" aria-live="polite">
          {data ? (data.rows.length ? <>{formatNumber(from)}–{formatNumber(to)}{total !== null && <> of {!count.data?.exact && "about "}{formatNumber(total)}</>}</> : `0 ${words.rows}`) : "Loading…"}
          {data && !query.isPlaceholderData && <span className="hidden text-ink-3 sm:inline"><span className="mx-1.5" aria-hidden>·</span>{formatDuration(data.durationMs)}</span>}
        </p>
        <div className="ml-auto flex items-center gap-1">
          <Select aria-label={`${capital(words.rows)} per page`} size="sm" className={cn("mr-1 hidden sm:inline-flex", mongo ? "w-36" : "w-28")} value={String(pageSize)} onValueChange={(n) => setParams({ n: n === "100" ? null : n, p: null })} options={PAGE_SIZES.map((n) => ({ value: String(n), label: `${n} ${words.rows}` }))} />
          <Button variant="ghost" size="icon-sm" aria-label="Previous page" disabled={page === 0} onClick={() => go(page - 1)}><ChevronLeft /></Button>
          <PageInput page={page} last={lastPage} onGo={go} />
          <Button variant="ghost" size="icon-sm" aria-label="Next page" disabled={!data?.hasMore || query.isPlaceholderData} onClick={() => go(page + 1)}><ChevronRight /></Button>
        </div>
      </div>
      <Inspector connectionId={connectionId} snapshot={snapshot} stack={stack} onChange={setStack} />
    </div>
  );
}

function PageInput({ page, last, onGo }: { page: number; last: number | null; onGo: (page: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    const n = Math.floor(Number(text));
    setText(null);
    if (text !== null && Number.isFinite(n) && n >= 1) onGo(Math.min(n - 1, last ?? n - 1));
  };
  return (
    <span className="tnum flex items-center gap-1.5">
      <input aria-label="Page" inputMode="numeric" value={text ?? String(page + 1)} onChange={(e) => setText(e.target.value.replace(/\D/g, ""))} onFocus={(e) => e.target.select()} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()}
        className="h-6 w-10 rounded border border-line bg-raised text-center text-xs outline-none focus:border-verdigris pointer-coarse:h-9 pointer-coarse:w-14" />
      {last !== null && <span className="text-ink-3">of {formatNumber(last + 1)}</span>}
    </span>
  );
}

export function GridSkeleton() {
  return (
    <div aria-busy className="h-full overflow-hidden">
      <div className="flex h-10 items-center gap-8 border-b border-line-strong bg-canvas px-4">{["w-6", "w-20", "w-28", "w-24", "w-16", "w-32"].map((w) => <Skeleton key={w} className={cn("h-3 shrink-0", w)} />)}</div>
      {Array.from({ length: 16 }, (_, i) => (
        <div key={i} className="flex h-[34px] items-center gap-8 border-b border-line/70 px-4" style={{ opacity: 1 - i / 18 }}>
          {["w-6", "w-20", "w-28", "w-24", "w-16", "w-32"].map((w) => <Skeleton key={w} className={cn("h-3 shrink-0", w)} />)}
        </div>
      ))}
    </div>
  );
}
