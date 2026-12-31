"use client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { EChartsType } from "echarts/core";
import { AreaChart, BarChart3, ChartColumn, ChartScatter, ChartSpline, Disc, Download, FileSpreadsheet, ImageDown, PieChart, SlidersHorizontal, SquareTerminal, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { NoRows } from "@/components/db/no-rows";
import { SnapshotGate } from "@/components/db/snapshot-gate";
import { SqlCode } from "@/components/db/sql-code";
import { useTerms } from "@/components/db/terms";
import { DataGrid } from "@/components/grid/data-grid";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/controls";
import { Sheet } from "@/components/ui/dialog";
import { CopyButton, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Label } from "@/components/ui/field";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Select, type SelectOption } from "@/components/ui/select";
import { api, errorMessage } from "@/lib/api";
import { downloadText, safeName } from "@/lib/download";
import { useMedia, useUrlState } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import type { ResultColumn } from "@/shared/browse";
import { dialectOf } from "@/shared/sql";
import { AGGREGATES, BUCKETS, chartSpec, chartSql, guessShape, isTimeColumn, missing, SCATTER_POINTS, shape, addUp, suggestCharts, type Aggregate, type Bucket, type ChartData, type ChartSpec, type ChartType } from "@/shared/chart";
import { listsFor } from "@/shared/chart-mongo";
import { indexSnapshot } from "@/shared/derive";
import { formatDuration, formatNumber, plural } from "@/shared/format";
import { uuid } from "@/shared/id";
import type { ColumnMeta, DatabaseSnapshot, TableMeta } from "@/shared/metadata";
import type { QueryResult } from "@/shared/query";
import { toCsv } from "@/shared/serialize";
import { capital } from "@/shared/terms";
import type { ChartMeta } from "./chart-view";

const ChartView = dynamic(() => import("./chart-view").then((m) => m.ChartView), { ssr: false, loading: () => <ChartSkeleton /> });

const TYPES: { value: ChartType; label: string; icon: LucideIcon }[] = [
  { value: "bar", label: "Bar", icon: ChartColumn }, { value: "line", label: "Line", icon: ChartSpline }, { value: "area", label: "Area", icon: AreaChart }, { value: "pie", label: "Pie", icon: PieChart },
  { value: "donut", label: "Donut", icon: Disc }, { value: "scatter", label: "Scatter", icon: ChartScatter }, { value: "histogram", label: "Histogram", icon: BarChart3 },
];
const NONE = "\u0000none";

const ChartSkeleton = () => <div className="flex h-full items-end gap-3 pb-6 pt-10" aria-hidden>{[42, 66, 54, 82, 71, 94, 63, 78, 48, 58].map((h, i) => <div key={i} className="flex-1" style={{ height: `${h}%` }}><Skeleton className="h-full rounded-b-none" /></div>)}</div>;

function parseSpec(text: string | null, snapshot: DatabaseSnapshot): ChartSpec | null {
  if (!text) return null;
  try {
    const spec = chartSpec.parse(JSON.parse(text));
    return indexSnapshot(snapshot).tables.has(spec.table) ? spec : null;
  } catch {
    return null; // The address bar is user input. Anything malformed starts a new chart.
  }
}

export function ChartsPage() {
  return (
    <SnapshotGate skeleton={<div className="flex h-full"><div className="hidden w-72 space-y-4 border-r border-line p-5 lg:block">{[1, 2, 3, 4].map((n) => <Skeleton key={n} className="h-8" />)}</div><div className="flex-1 p-8"><ChartSkeleton /></div></div>}>
      {(snapshot, connection) => (connection.local === "structure" ? <NoRows /> : <Charts key={connection.id} snapshot={snapshot} connectionId={connection.id} />)}
    </SnapshotGate>
  );
}

function Charts({ snapshot, connectionId }: { snapshot: DatabaseSnapshot; connectionId: string }) {
  const [params, setParams] = useUrlState();
  const sql = params.get("sql");
  const text = params.get("c");
  const spec = useMemo(() => parseSpec(text, snapshot), [text, snapshot]);
  const setSpec = (next: ChartSpec | null, push = false) => setParams({ c: next ? JSON.stringify(next) : null, sql: null }, push);
  if (sql) return <FromSql key={sql} sql={sql} connectionId={connectionId} onLeave={() => setParams({ sql: null })} />;
  if (!spec) return <Start snapshot={snapshot} onPick={(s) => setSpec(s, true)} />;
  return <Builder snapshot={snapshot} connectionId={connectionId} spec={spec} onChange={setSpec} />;
}

const newSpec = (table: TableMeta): ChartSpec => {
  const x = table.columns.find((c) => c.family === "enum") ?? table.columns.find((c) => c.few && !c.lists) ?? table.columns.find(isTimeColumn) ?? table.columns.find((c) => c.family === "boolean" || c.family === "text") ?? table.columns[0];
  return chartSpec.parse({ type: isTimeColumn(x) ? "line" : "bar", table: table.id, x: x.name });
};

function Start({ snapshot, onPick }: { snapshot: DatabaseSnapshot; onPick: (spec: ChartSpec) => void }) {
  const words = useTerms();
  const ideas = useMemo(() => suggestCharts(snapshot), [snapshot]);
  const tables = snapshot.tables.filter((t) => t.columns.length);
  if (!tables.length) return <EmptyState className="h-full" icon={<ChartColumn />} title="Nothing to chart yet">This database has no {words.tables}. Create one, then refresh the schema.</EmptyState>;
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-4 pb-16 pt-6 md:px-8 md:pt-12">
        <h1 className="text-xl font-semibold tracking-tight">Data Visualization</h1>
        <p className="mt-0.5 text-sm text-ink-2">Choose a {words.table} to start from, or open a chart suggested by {snapshot.engine === "mongodb" ? "what your documents hold" : "your schema"}.</p>
        <div className="mt-6 max-w-sm"><TableSelect snapshot={snapshot} value={undefined} onChange={(t) => onPick(newSpec(t))} /></div>
        {ideas.length > 0 && (
          <section className="mt-10">
            <h2 className="mb-2 text-sm font-medium">Suggested</h2>
            <ul className="divide-y divide-line border-y border-line">
              {ideas.map(({ title, spec }) => {
                const Icon = TYPES.find((t) => t.value === spec.type)!.icon;
                return <li key={title}><button type="button" onClick={() => onPick(spec)} className="focus-inset flex w-full items-center gap-3 px-2 py-3 text-left hover:bg-hover"><Icon className="size-4.5 shrink-0 text-verdigris" strokeWidth={1.7} /><span className="min-w-0 truncate text-base">{title}</span><span className="ml-auto hidden shrink-0 text-xs text-ink-3 sm:inline">{spec.table}</span></button></li>;
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

function TableSelect({ snapshot, value, onChange }: { snapshot: DatabaseSnapshot; value: string | undefined; onChange: (table: TableMeta) => void }) {
  const { tables } = indexSnapshot(snapshot), words = useTerms();
  return <Select aria-label={capital(words.table)} placeholder={`Choose a ${words.table}`} value={value} onValueChange={(id) => onChange(tables.get(id)!)} options={snapshot.tables.filter((t) => t.columns.length).map((t) => ({ value: t.id, label: t.name, group: t.schema }))} />;
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="flex flex-col gap-1.5"><Label>{label}</Label>{children}</div>;
const columnOption = (c: ColumnMeta | ResultColumn): SelectOption => ({ value: c.name, label: c.name });

function TypePicker({ value, onChange, types = TYPES }: { value: ChartType; onChange: (type: ChartType) => void; types?: typeof TYPES }) {
  return (
    <div role="radiogroup" aria-label="Chart type" className="grid grid-cols-4 gap-1">
      {types.map((t) => (
        <button key={t.value} type="button" role="radio" aria-checked={t.value === value} onClick={() => onChange(t.value)} className={cn("flex flex-col items-center gap-1 rounded-md py-2 text-2xs text-ink-2 transition-colors hover:bg-hover hover:text-ink", t.value === value && "bg-active font-medium text-ink")}><t.icon className="size-4.5" strokeWidth={1.7} />{t.label}</button>
      ))}
    </div>
  );
}

function Builder({ snapshot, connectionId, spec, onChange }: { snapshot: DatabaseSnapshot; connectionId: string; spec: ChartSpec; onChange: (spec: ChartSpec | null) => void }) {
  const table = indexSnapshot(snapshot).tables.get(spec.table)!;
  const words = useTerms();
  const problem = missing(spec, table)?.replace(/\bcolumn\b/g, words.column) ?? null;
  const sql = problem ? null : chartSql(spec, table, dialectOf(snapshot.engine));
  const x = table.columns.find((c) => c.name === spec.x);
  const time = isTimeColumn(x);
  const numbers = table.columns.filter((c) => c.family === "number");
  const slices = spec.type === "pie" || spec.type === "donut";
  // Taking a list apart gives one line per item, so what's counted then are items.
  const lists = listsFor(table, [spec.x, spec.agg === "count" ? null : spec.y, slices ? null : spec.group]);
  const countable = "lists" in lists && lists.lists.length ? "list items" : words.rows;
  const patch = (change: Partial<ChartSpec>) => {
    const next = { ...spec, ...change };
    // Switching type keeps what still makes sense and repairs the rest.
    const at = (name: string | null) => table.columns.find((c) => c.name === name);
    if (next.type === "histogram" && at(next.x)?.family !== "number") next.x = numbers[0]?.name ?? next.x;
    if (next.type === "scatter") {
      if (at(next.x)?.family !== "number" && !isTimeColumn(at(next.x))) next.x = numbers[0]?.name ?? next.x;
      if (at(next.y)?.family !== "number") next.y = (numbers.find((c) => c.name !== next.x) ?? numbers[0])?.name ?? null;
    }
    if ((next.type === "pie" || next.type === "donut") && !["count", "sum"].includes(next.agg)) next.agg = "count";
    if (next.agg !== "count" && next.agg !== "distinct" && at(next.y)?.family !== "number") next.y = numbers[0]?.name ?? null;
    if (next.agg === "distinct" && !next.y) next.y = table.columns[0].name;
    if (next.group === next.x) next.group = null;
    onChange(next);
  };
  const valueName = spec.type === "scatter" ? (spec.y ?? "") : spec.agg === "count" ? capital(countable) : `${{ distinct: "Distinct", sum: "Sum of", avg: "Average", median: "Median", min: "Lowest", max: "Highest" }[spec.agg]} ${spec.y}`;
  const title = spec.type === "scatter" ? `${spec.y} against ${spec.x}` : spec.type === "histogram" ? `Spread of ${spec.x}` : `${valueName} by ${spec.x}${spec.group && !slices ? ` and ${spec.group}` : ""}`;
  const additive = spec.agg === "count" || spec.agg === "sum";
  const toData = useCallback((r: QueryResult) => shape(spec, r.columns, r.rows), [spec]);
  const meta = useMemo<ChartMeta>(() => ({ type: spec.type, bucket: spec.bucket, stacked: Boolean(spec.group) && additive && spec.type !== "line", xName: spec.x, valueName }), [spec, additive, valueName]);

  const controls = (
    <div className="flex flex-col gap-5 p-4 lg:p-5">
      <TypePicker value={spec.type} onChange={(type) => patch({ type })} />
      <Row label={capital(words.table)}><TableSelect snapshot={snapshot} value={spec.table} onChange={(t) => onChange({ ...newSpec(t), type: ["bar", "line", "area"].includes(spec.type) ? newSpec(t).type : "bar" })} /></Row>
      <Row label={spec.type === "histogram" ? `Number ${words.column}` : spec.type === "scatter" ? "Across" : slices ? "Slice by" : "Across"}>
        <Select aria-label="Column across" value={spec.x} onValueChange={(v) => patch({ x: v })} options={(spec.type === "histogram" ? numbers : spec.type === "scatter" ? table.columns.filter((c) => c.family === "number" || isTimeColumn(c)) : table.columns.filter((c) => !["json", "binary"].includes(c.family))).map(columnOption)} />
        {time && !["scatter", "histogram"].includes(spec.type) && <Select aria-label="Time step" value={spec.bucket} onValueChange={(v) => patch({ bucket: v as Bucket })} options={BUCKETS.map((b) => ({ value: b, label: `By ${b}` }))} />}
      </Row>
      {spec.type === "scatter" && <Row label="Up"><Select aria-label="Column up" value={spec.y ?? undefined} onValueChange={(v) => patch({ y: v })} options={numbers.map(columnOption)} placeholder="Choose a number" /></Row>}
      {!["scatter", "histogram"].includes(spec.type) && (
        <Row label="Value">
          <Select aria-label="Aggregation" value={spec.agg} onValueChange={(v) => patch({ agg: v as Aggregate })} options={Object.entries(AGGREGATES).filter(([k]) => !slices || k === "count" || k === "sum").map(([value, label]) => ({ value, label: value === "count" ? `Count of ${countable}` : label, disabled: value !== "count" && value !== "distinct" && !numbers.length }))} />
          {spec.agg !== "count" && <Select aria-label={`${capital(words.column)} to aggregate`} placeholder={`Choose a ${words.column}`} value={spec.y ?? undefined} onValueChange={(v) => patch({ y: v })} options={(spec.agg === "distinct" ? table.columns : numbers).map(columnOption)} />}
        </Row>
      )}
      {!slices && spec.type !== "histogram" && <Row label="Split by"><Select aria-label="Split by" value={spec.group ?? NONE} onValueChange={(v) => patch({ group: v === NONE ? null : v })} options={[{ value: NONE, label: "Nothing" }, ...table.columns.filter((c) => c.name !== spec.x && ["text", "enum", "boolean", "uuid", "number"].includes(c.family)).map(columnOption)]} /></Row>}
      {!slices && !time && !["scatter", "histogram"].includes(spec.type) && <Row label="Show"><Select aria-label="Categories shown" value={String(spec.top)} onValueChange={(v) => patch({ top: Number(v) })} options={[5, 8, 12, 20, 30, 50].map((n) => ({ value: String(n), label: `Top ${n}` }))} /></Row>}
      {spec.type === "histogram" && <Row label="Ranges"><Select aria-label="Number of ranges" value={String(spec.bins)} onValueChange={(v) => patch({ bins: Number(v) })} options={[10, 16, 24, 40, 60].map((n) => ({ value: String(n), label: `${n} ranges` }))} /></Row>}
    </div>
  );
  return <Stage connectionId={connectionId} title={title} subtitle={spec.table} sql={sql} problem={problem} meta={meta} controls={controls} toData={toData}
    note={(r) => spec.type === "scatter" && r.rows.length >= SCATTER_POINTS ? `Showing ${formatNumber(SCATTER_POINTS)} ${words.rows}${/TABLESAMPLE|\$sample/.test(sql ?? "") ? ", sampled at random" : ""}.` : null} />;
}

/** Charts any query result, chosen by column rather than by table. */
function FromSql({ sql, connectionId, onLeave }: { sql: string; connectionId: string; onLeave: () => void }) {
  const words = useTerms();
  const [type, setType] = useState<ChartType>("bar");
  const [choice, setChoice] = useState<{ x: string; value: string; series: string | null } | null>(null);
  const { data: result } = useChartQuery(connectionId, sql);
  const columns = result?.columns ?? NO_COLUMNS;
  const at = useMemo(() => {
    const guess = guessShape(columns);
    return choice ?? (guess && { x: columns[guess.x].name, value: columns[guess.value].name, series: guess.series < 0 ? null : columns[guess.series].name });
  }, [choice, columns]);
  const numbers = columns.filter((c) => c.family === "number");
  const set = (change: Partial<NonNullable<typeof at>>) => at && setChoice({ ...at, ...change });
  const slices = type === "pie" || type === "donut";
  const meta: ChartMeta = useMemo(() => ({ type, stacked: false, xName: at?.x ?? "", valueName: at?.value ?? "" }), [type, at]);
  const pick = useCallback((r: QueryResult) => {
    const find = (n: string | null) => (n === null ? -1 : r.columns.findIndex((c) => c.name === n));
    const [x, v, s] = [find(at?.x ?? null), find(at?.value ?? null), slices ? -1 : find(at?.series ?? null)];
    if (x < 0 || v < 0) return null;
    const order = [["x", x], ...(type === "scatter" ? [["y", v]] : []), ...(s < 0 ? [] : [["series", s]]), ...(type === "scatter" ? [] : [["value", v]])] as [string, number][];
    const rows = r.rows.map((row) => order.map(([, i]) => row[i]));
    return { columns: order.map(([name, i]) => ({ ...r.columns[i], name })), rows: type === "scatter" ? rows : addUp(rows) };
  }, [at, type, slices]);
  const toData = useCallback((r: QueryResult): ChartData | null => {
    const picked = pick(r);
    if (!picked) return null;
    return shape({ type, agg: slices ? "sum" : "avg", bins: 24 }, picked.columns, slices ? picked.rows.toSorted((a, b) => Number(b.at(-1)) - Number(a.at(-1))) : picked.rows);
  }, [pick, type, slices]);
  const added = useMemo(() => type !== "scatter" && result && (pick(result)?.rows.length ?? 0) < result.rows.length, [pick, type, result]);
  const controls = (
    <div className="flex flex-col gap-5 p-4 lg:p-5">
      <TypePicker value={type} onChange={setType} types={TYPES.filter((t) => t.value !== "histogram")} />
      {at && <>
        <Row label={slices ? "Slice by" : "Across"}><Select aria-label="Column across" value={at.x} onValueChange={(x) => set({ x })} options={columns.map(columnOption)} /></Row>
        <Row label={type === "scatter" ? "Up" : "Value"}><Select aria-label="Value column" value={at.value} onValueChange={(value) => set({ value })} options={numbers.map(columnOption)} /></Row>
        {!slices && <Row label="Split by"><Select aria-label="Split by" value={at.series ?? NONE} onValueChange={(v) => set({ series: v === NONE ? null : v })} options={[{ value: NONE, label: "Nothing" }, ...columns.filter((c) => c.name !== at.x && c.name !== at.value).map(columnOption)]} /></Row>}
      </>}
      <Button onClick={onLeave}>Start from a {words.table} instead</Button>
    </div>
  );
  return <Stage connectionId={connectionId} title="Your query" subtitle={at ? `${at.value} by ${at.x}` : ""} sql={sql} problem={null} meta={meta} controls={controls} toData={toData} note={() => (added ? `${capital(words.rows)} with the same ${[at?.x, !slices && at?.series].filter(Boolean).join(" and ")} are added up.` : null)} />;
}

const NO_COLUMNS: ResultColumn[] = [];
const useChartQuery = (connectionId: string, sql: string | null) => useQuery({
  queryKey: ["chart", connectionId, sql],
  queryFn: ({ signal }) => api<QueryResult>(`/connections/${connectionId}/query`, { body: { runId: uuid(), sql, limit: 5000, timeoutMs: 30_000, source: "chart" }, signal }),
  enabled: sql !== null, staleTime: 60_000, placeholderData: keepPreviousData, retry: false,
});

type Drawn = { data: ChartData | null; meta: ChartMeta };
function Stage({ connectionId, title, subtitle, sql, problem, meta, controls, toData, note }: {
  connectionId: string; title: string; subtitle: string; sql: string | null; problem: string | null; meta: ChartMeta; controls: ReactNode;
  toData: (result: QueryResult) => ChartData | null; note: (result: QueryResult) => string | null;
}) {
  const words = useTerms();
  const [view, setView] = useState<"chart" | "table" | "sql">("chart");
  const [sheet, setSheet] = useState(false);
  const wide = useMedia("(min-width: 1024px)");
  const chart = useRef<EChartsType | null>(null);
  const query = useChartQuery(connectionId, sql);
  const result = query.data;
  const fresh = result && !query.isPlaceholderData ? result : null;
  const now = useMemo<Drawn | null>(() => fresh && { data: toData(fresh), meta }, [fresh, toData, meta]);
  // While a new result loads, the old one stays on screen with the shape it was drawn with.
  const [last, setLast] = useState<Drawn | null>(null);
  if (now && now !== last) setLast(now);
  const show = now ?? last;
  const data = now?.data;
  const empty = show?.data && (show.data.kind === "category" ? !show.data.labels.length : show.data.kind === "points" ? !show.data.series.length : !show.data.bins.length);
  const file = safeName(title);
  const savePng = () => {
    const url = chart.current?.getDataURL({ pixelRatio: 2, backgroundColor: getComputedStyle(document.querySelector("#main")!).backgroundColor });
    if (url) Object.assign(document.createElement("a"), { href: url, download: `${file}.png` }).click();
  };
  const grid = useMemo(() => result?.columns.map((c, i) => ({ ...c, id: `${i}:${c.name}` })) ?? [], [result]);
  const notes = [result && !query.isPlaceholderData && note(result), result?.limited && `Only the first ${formatNumber(result.rows.length)} ${words.rows} are drawn.`, data && "folded" in data && data.folded > 0 && (data.kind === "category" && !["pie", "donut"].includes(meta.type) && !data.series.some((s) => s.name === "Other") ? `${plural(data.folded, "smaller group")} left out.` : `“Other” adds up ${plural(data.folded, "smaller group")}.`)].filter(Boolean);

  return (
    <div className="flex h-full">
      {wide && <aside aria-label="Chart settings" className="w-72 shrink-0 overflow-y-auto border-r border-line">{controls}</aside>}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2.5 px-4 pb-2 pt-4 md:px-6 md:pt-5">
          <div className="min-w-0 flex-1 basis-48"><h1 className="truncate text-lg font-semibold tracking-tight">{title}</h1><p className="truncate text-xs text-ink-2">{subtitle}</p></div>
          <Segmented aria-label="Show as" value={view} onValueChange={setView} items={[{ value: "chart", label: "Chart" }, { value: "table", label: "Table" }, { value: "sql", label: capital(words.query) }]} />
          <div className="flex items-center gap-1.5">
            {!wide && <Button size="sm" onClick={() => setSheet(true)}><SlidersHorizontal /> Edit</Button>}
            <Menu>
              <MenuTrigger asChild><Button size="sm" disabled={!result || !sql}><Download /> Export</Button></MenuTrigger>
              <MenuContent align="end">
                <MenuItem disabled={view !== "chart" || Boolean(empty)} onSelect={savePng}><ImageDown /> PNG image</MenuItem>
                <MenuItem onSelect={() => result && downloadText(`${file}.csv`, toCsv(result.columns, result.rows), "text/csv;charset=utf-8")}><FileSpreadsheet /> CSV file</MenuItem>
              </MenuContent>
            </Menu>
          </div>
        </div>
        <div className={cn("relative min-h-0 flex-1 transition-opacity", query.isPlaceholderData && "opacity-55")}>
          {problem ? <EmptyState className="h-full" icon={<ChartColumn />} title={problem} action={!wide && <Button onClick={() => setSheet(true)}>Edit chart</Button>} />
            : query.isError ? <ErrorState className="h-full" title="The chart's query failed" onRetry={() => void query.refetch()}>{errorMessage(query.error)}</ErrorState>
            : view === "sql" ? <div className="h-full overflow-auto px-4 pb-6 md:px-6"><div className="relative rounded-lg border border-line bg-canvas"><SqlCode sql={sql!} className="p-4" /><CopyButton value={sql!} label={`Copy ${words.query}`} className="absolute right-2 top-2" /></div><Button asChild size="sm" className="mt-3"><Link href={`/db/${connectionId}/sql?${new URLSearchParams({ new: "1", sql: sql! })}`}><SquareTerminal /> Open in {words.query === "SQL" ? "SQL Playground" : "Playground"}</Link></Button></div>
            : !result || !show ? <div className="h-full px-4 md:px-6"><ChartSkeleton /></div>
            : view === "table" ? <div className="h-full border-t border-line"><DataGrid label={title} columns={grid} rows={result.rows} empty={<EmptyState title={`No ${words.rows}`} />} /></div>
            : !show.data ? <EmptyState className="h-full" icon={<ChartColumn />} title="This result can't be charted">A chart needs at least one number column and one more column to place it by.</EmptyState>
            : empty ? <EmptyState className="h-full" icon={<ChartColumn />} title="No values to draw">{show.data.kind === "bins" ? `Every value in this ${words.column} is the same, or there are none.` : "The query ran, and nothing matched."}</EmptyState>
            : <div className="absolute inset-0 px-4 pb-3 md:px-6"><ChartView data={show.data} meta={show.meta} label={`${title}. Switch to Table for the exact values.`} chartRef={chart} /></div>}
        </div>
        <p role="status" className="tnum flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 border-t border-line px-4 py-1.5 text-xs text-ink-3 md:px-6">{query.isFetching ? "Running the query…" : result && !problem ? <><span>{plural(result.rows.length, words.query === "SQL" ? "row" : "result")} in {formatDuration(result.durationMs)}</span>{notes.map((n) => <span key={String(n)} className="text-ink-2">{n}</span>)}</> : null}</p>
      </div>
      {!wide && <Sheet open={sheet} onOpenChange={setSheet} title="Edit chart">{controls}</Sheet>}
    </div>
  );
}
