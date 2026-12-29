"use client";
import { ReactFlowProvider } from "@xyflow/react";
import { Boxes, Ellipsis, Expand, Eye, FileDown, Focus, Network, Orbit, RotateCcw, Search, Share2, Shrink, Waypoints } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { KindGlyph } from "@/components/db/glyphs";
import { SnapshotGate } from "@/components/db/snapshot-gate";
import { useTerms } from "@/components/db/terms";
import { Button } from "@/components/ui/button";
import { Checkbox, Segmented } from "@/components/ui/controls";
import { EmptyState, Skeleton, useCopy } from "@/components/ui/feedback";
import { Menu, MenuCheckItem, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Popover, PopoverContent, PopoverTrigger } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { downloadText, safeName } from "@/lib/download";
import { useUrlState } from "@/lib/hooks";
import { rankMatches } from "@/lib/search";
import { cn } from "@/lib/utils";
import { toMermaid } from "@/shared/ddl";
import { indexSnapshot, schemaColor } from "@/shared/derive";
import type { DatabaseSnapshot, TableMeta } from "@/shared/metadata";
import { capital, termsFor } from "@/shared/terms";
import { useDiagram, type ColumnMode } from "@/stores/diagram";
import { Canvas, CanvasSkeleton, type CameraApi, type Graph } from "./canvas";
import { Details } from "./details";
import { SnapshotContext } from "./lit";
import { buildDependencies, buildRelations, buildSchemaMap, buildTables, neighbourhood } from "./model";

const Strata = dynamic(() => import("./strata").then((m) => m.Strata), { ssr: false, loading: () => <CanvasSkeleton /> });

const VIEWS = [
  { value: "er", label: "Diagram", icon: Waypoints },
  { value: "schemas", label: "Schema map", icon: Boxes },
  { value: "deps", label: "Dependencies", icon: Network },
  { value: "focus", label: "One table", icon: Focus },
  { value: "3d", label: "3D", icon: Orbit },
] as const;
type View = (typeof VIEWS)[number]["value"];

export function DiagramPage() {
  return (
    <SnapshotGate skeleton={<div className="relative h-full"><div className="flex h-12 items-center border-b border-line px-4"><Skeleton className="h-5 w-72" /></div><CanvasSkeleton /></div>}>
      {(snapshot, connection) => (
        <SnapshotContext.Provider value={snapshot}>
          <ReactFlowProvider key={connection.id}><Workspace snapshot={snapshot} connectionId={connection.id} /></ReactFlowProvider>
        </SnapshotContext.Provider>
      )}
    </SnapshotGate>
  );
}

/** Big diagrams open with fewer columns, so the shape of the database is readable first. */
const defaultMode = (tables: number): ColumnMode => (tables <= 14 ? "all" : tables <= 150 ? "keys" : "names");
const EMPTY: string[] = [];

function Workspace({ snapshot, connectionId }: { snapshot: DatabaseSnapshot; connectionId: string }) {
  const words = termsFor(snapshot.engine);
  const [params, setParams] = useUrlState();
  const view: View = VIEWS.find((v) => v.value === params.get("view"))?.value ?? "er";
  const { tables, neighbours } = indexSnapshot(snapshot);
  const picked = useDiagram((s) => s.picked);
  const pick = useDiagram((s) => s.pick);
  const hiddenIds = useDiagram((s) => s.hidden[connectionId]) ?? EMPTY;
  const setHidden = useDiagram((s) => s.setHidden);
  const resetLayout = useDiagram((s) => s.resetLayout);
  const [chosenGroup, setGroup] = useState<boolean | null>(null);
  const [chosenMode, setMode] = useState<ColumnMode | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [full, setFull] = useState(false);
  const camera = useRef<CameraApi | null>(null);
  const { copied, copy } = useCopy();

  const requested = params.get("t");
  // With no table named, start from the best connected one.
  const focus = useMemo(() => {
    if (requested && tables.has(requested)) return requested;
    return [...neighbours].sort((a, b) => b[1].size - a[1].size)[0]?.[0] ?? null;
  }, [requested, tables, neighbours]);
  const depth = Math.min(3, Math.max(1, Number(params.get("depth")) || 1));

  const hidden = useMemo(() => new Set(hiddenIds), [hiddenIds]);
  const visible = useMemo(() => new Set(snapshot.tables.filter((t) => !hidden.has(t.id)).map((t) => t.id)), [snapshot, hidden]);
  const mode = chosenMode ?? defaultMode(view === "focus" && focus ? neighbourhood(snapshot, focus, depth).size : visible.size);

  // Boxes per schema need room. Small diagrams stay larger with colour alone.
  const group = view === "er" && (chosenGroup ?? visible.size > 60) && snapshot.schemas.length > 1;

  const graph = useMemo((): Graph => {
    const base = `${connectionId}:${snapshot.capturedAt}:${view}`;
    if (view === "schemas") return { key: base, ...buildSchemaMap(snapshot), options: { direction: "RIGHT", group: false, spacing: 48 } };
    if (view === "deps") {
      const nodes = buildTables(snapshot, visible, "names", expanded, true);
      return { key: `${base}:${[...visible].join()}`, nodes, edges: buildDependencies(snapshot, visible), options: { direction: "RIGHT", group: false, spacing: 22 } };
    }
    const ids = view === "focus" && focus ? neighbourhood(snapshot, focus, depth) : visible;
    const nodes = buildTables(snapshot, ids, mode, expanded);
    const reads = view === "focus" ? buildDependencies(snapshot, ids).filter((e) => e.type === "link" && e.data?.kind === "reads") : [];
    return {
      key: `${base}:${group}:${mode}:${[...expanded].join()}:${[...ids].join()}`, nodes, edges: [...buildRelations(snapshot, ids, nodes), ...reads],
      options: { direction: "RIGHT", group, spacing: group ? 32 : 26, gap: group ? 72 : 92 },
    };
  }, [snapshot, connectionId, view, visible, mode, expanded, focus, depth, group]);
  const storageKey = view === "focus" ? null : `${connectionId}:${view}${view === "er" ? `:${mode}${group ? ":grouped" : ""}` : ""}`;
  const moved = useDiagram((s) => (storageKey ? Boolean(s.positions[storageKey]) : false));

  // The table in the address bar starts selected, and leaving the page clears the selection.
  useEffect(() => {
    if (requested && tables.has(requested)) pick({ type: "table", id: requested });
    return () => pick(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on entry
  }, []);

  const changeView = (next: View) => {
    const table = picked?.type === "table" ? picked.id : null;
    setParams({ view: next === "er" ? null : next, ...(next === "focus" && table ? { t: table } : {}) });
    if (picked && (next === "schemas") !== (picked.type === "schema")) pick(null);
  };
  const focusOn = (id: string) => { setParams({ view: "focus", t: id }); pick({ type: "table", id }); };
  const choose = (table: TableMeta) => {
    if (view === "focus") return focusOn(table.id);
    if (view === "schemas") return pick({ type: "schema", id: table.schema });
    if (hidden.has(table.id)) setHidden(connectionId, hiddenIds.filter((id) => id !== table.id));
    pick({ type: "table", id: table.id });
    camera.current?.center(table.id);
  };

  const toggleFull = () => {
    if (full) { setFull(false); if (document.fullscreenElement) void document.exitFullscreen(); }
    else { setFull(true); void document.documentElement.requestFullscreen?.().catch(() => {}); }
  };
  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) setFull(false); };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  if (!snapshot.tables.length) return <EmptyState className="h-full" icon={<Waypoints />} title={`No ${words.tables} to draw yet`}>Create a {words.table}, then refresh the schema. {capital(words.links)} become lines between {words.tables}.</EmptyState>;

  const shownIds = () => new Set(graph.nodes.map((n) => n.id));
  const mermaid = () => toMermaid(snapshot, view === "schemas" ? visible : shownIds());
  const views = VIEWS.map((v) => (v.value === "focus" ? { ...v, label: `One ${words.table}` } : v));
  const columnOptions = [{ value: "all", label: `All ${words.columns}` }, { value: "keys", label: "Keys only" }, { value: "names", label: "Names only" }];

  return (
    <div className={cn("flex h-full flex-col", full && "fixed inset-0 z-40 bg-panel")}>
      <h1 className="sr-only">Relationships in {snapshot.database}</h1>
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-2 md:px-3">
        <Segmented className="max-lg:hidden" aria-label="View" value={view} onValueChange={changeView} items={views.map((v) => ({ value: v.value, label: <><v.icon /> {v.label}</> }))} />
        <Select className="w-40 lg:hidden" aria-label="View" value={view} onValueChange={(v) => changeView(v as View)} options={views.map((v) => ({ value: v.value, label: v.label }))} />
        <div className="ml-auto flex items-center gap-1.5">
          {(view === "er" || view === "focus") && <Select size="sm" className="w-32 max-sm:hidden" aria-label={`${capital(words.columns)} shown`} value={mode} onValueChange={(v) => setMode(v as ColumnMode)} options={columnOptions} />}
          {(view === "er" || view === "deps" || view === "3d") && <TablePicker snapshot={snapshot} hidden={hidden} onChange={(ids) => setHidden(connectionId, ids)} />}
          <Menu>
            <Tooltip label="Layout and export"><MenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="Layout and export"><Ellipsis /></Button></MenuTrigger></Tooltip>
            <MenuContent align="end" className="w-56">
              {(view === "er" || view === "focus") && <div className="sm:hidden">{columnOptions.map((o) => <MenuItem key={o.value} onSelect={() => setMode(o.value as ColumnMode)}><Eye /> {o.label}</MenuItem>)}<MenuSeparator /></div>}
              {view === "er" && snapshot.schemas.length > 1 && <MenuCheckItem checked={group} onCheckedChange={(v) => setGroup(v === true)}><Boxes /> Group by schema</MenuCheckItem>}
              <MenuItem disabled={!moved} onSelect={() => storageKey && resetLayout(storageKey)}><RotateCcw /> Reset to automatic layout</MenuItem>
              <MenuSeparator />
              <MenuItem onSelect={() => void copy(mermaid())}><Share2 /> Copy as Mermaid</MenuItem>
              <MenuItem onSelect={() => downloadText(`${safeName(snapshot.database)}.mmd`, mermaid())}><FileDown /> Download Mermaid file</MenuItem>
            </MenuContent>
          </Menu>
          <Tooltip label={full ? "Leave full screen" : "Full screen"}><Button variant="ghost" size="icon-sm" aria-label={full ? "Leave full screen" : "Full screen"} onClick={toggleFull}>{full ? <Shrink /> : <Expand />}</Button></Tooltip>
          <span role="status" className="sr-only">{copied && "Copied"}</span>
        </div>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden bg-canvas">
        {view === "3d" ? <Strata snapshot={snapshot} visible={visible} cameraRef={camera} onFlat={() => changeView("er")} /> : (
          <Canvas graph={graph} storageKey={storageKey} regions={group} cameraRef={camera} panelOpen={Boolean(picked)} onExpand={(id) => setExpanded((s) => new Set(s).add(id))} />
        )}
        <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-wrap items-start gap-2 *:pointer-events-auto">
          <TableSearch key={view} snapshot={snapshot} onChoose={choose} placeholder={view === "focus" && focus ? focus : `Find a ${words.table}`} />
          {view === "focus" && (
            <div className="flex h-8 items-center gap-2 rounded-lg bg-raised pl-2.5 pr-0.5 text-xs text-ink-2 shadow-[0_0_0_1px_var(--line),var(--shadow-lift)] pointer-coarse:h-10">
              Steps away
              <Segmented size="sm" aria-label="Steps away" value={String(depth)} onValueChange={(v) => setParams({ depth: v === "1" ? null : v })} items={["1", "2", "3"].map((v) => ({ value: v, label: v }))} />
            </div>
          )}
        </div>
        {!visible.size && view !== "schemas" && view !== "focus" && (
          <EmptyState className="absolute inset-0" title={`Every ${words.table} is hidden`} action={<Button variant="primary" onClick={() => setHidden(connectionId, [])}>Show all {words.tables}</Button>} />
        )}
        <AnimatePresence>
          {picked && (
            <motion.aside
              key="details" aria-label="Details"
              initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }} transition={{ duration: 0.2, ease: [0.22, 0.8, 0.28, 1] }}
              className="absolute z-20 flex flex-col overflow-hidden bg-raised shadow-pop max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[52%] max-md:rounded-t-xl md:bottom-3 md:right-3 md:top-3 md:w-[332px] md:rounded-xl"
            >
              <Details picked={picked} snapshot={snapshot} connectionId={connectionId} onCenter={(id) => camera.current?.center(id)} onFocus={focusOn}
                onHide={view === "er" || view === "deps" || view === "3d" ? (id) => { setHidden(connectionId, [...hiddenIds, id]); pick(null); } : undefined} />
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function TableSearch({ snapshot, onChoose, placeholder }: { snapshot: DatabaseSnapshot; onChoose: (table: TableMeta) => void; placeholder: string }) {
  const words = useTerms();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const { schemaOrder } = indexSnapshot(snapshot);
  const text = query.trim();
  const results = useMemo(() => (text ? rankMatches(snapshot.tables, text, (t) => t.name, (t) => `${t.id} ${t.columns.map((c) => c.name).join(" ")}`).slice(0, 8) : []), [snapshot, text]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !(e.target as HTMLElement).closest("input,textarea,[contenteditable]")) { e.preventDefault(); input.current?.focus(); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  const choose = (t: TableMeta) => { onChoose(t); setQuery(""); setOpen(false); input.current?.blur(); };
  const showing = open && text.length > 0;
  return (
    <div className="relative w-full sm:w-60">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" />
      <input
        ref={input} value={query} placeholder={placeholder} aria-label={`Find a ${words.table}`} role="combobox" aria-expanded={showing} aria-controls="diagram-results" aria-activedescendant={showing && results[active] ? `diagram-result-${active}` : undefined}
        onChange={(e) => { setQuery(e.target.value); setActive(0); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(i + 1, results.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
          if (e.key === "Enter" && results[active]) choose(results[active]);
          if (e.key === "Escape") { setQuery(""); input.current?.blur(); }
        }}
        className="h-8 w-full rounded-lg bg-raised pl-8 pr-3 text-sm shadow-[0_0_0_1px_var(--line),var(--shadow-lift)] outline-none placeholder:text-ink-3 focus:shadow-[0_0_0_2px_var(--verdigris)] pointer-coarse:h-11"
      />
      {showing && (
        <ul id="diagram-results" role="listbox" aria-label={capital(words.tables)} className="absolute inset-x-0 top-full mt-1.5 rounded-lg bg-raised p-1 shadow-pop">
          {results.map((t, i) => (
            <li key={t.id} id={`diagram-result-${i}`} role="option" aria-selected={i === active} onPointerMove={() => setActive(i)} onPointerDown={(e) => { e.preventDefault(); choose(t); }}
              className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm pointer-coarse:py-2.5", i === active && "bg-hover")}>
              <span className="size-2 shrink-0 rounded-[2px]" style={{ background: schemaColor(schemaOrder, t.schema) }} />
              <span className="truncate">{t.name}</span><span className="ml-auto truncate text-xs text-ink-3">{t.schema}</span>
            </li>
          ))}
          {!results.length && <li className="px-2 py-1.5 text-sm text-ink-3">No {words.table} matches “{text}”.</li>}
        </ul>
      )}
    </div>
  );
}

/** Show or hide tables, one at a time or a schema at once. */
function TablePicker({ snapshot, hidden, onChange }: { snapshot: DatabaseSnapshot; hidden: Set<string>; onChange: (hidden: string[]) => void }) {
  const words = useTerms();
  const [filter, setFilter] = useState("");
  const { schemaOrder } = indexSnapshot(snapshot);
  const query = filter.trim().toLowerCase();
  const groups = [...Map.groupBy(snapshot.tables.filter((t) => !query || t.id.toLowerCase().includes(query)), (t) => t.schema)];
  const set = (ids: string[], show: boolean) => {
    const next = new Set(hidden);
    for (const id of ids) if (show) next.delete(id); else next.add(id);
    onChange([...next]);
  };
  const shown = snapshot.tables.filter((t) => !hidden.has(t.id)).length;
  return (
    <Popover onOpenChange={() => setFilter("")}>
      <PopoverTrigger asChild><Button size="sm"><Eye /><span className="tnum">{shown}<span className="font-normal text-ink-3"> of {snapshot.tables.length}</span></span><span className="sr-only">{words.tables} shown. Choose {words.tables}</span></Button></PopoverTrigger>
      <PopoverContent align="end" className="flex max-h-[min(30rem,var(--radix-popover-content-available-height))] w-72 flex-col p-0">
        <div className="flex items-center gap-1 border-b border-line p-1.5">
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Filter ${words.tables}`} aria-label={`Filter ${words.tables}`} className="h-7 min-w-0 flex-1 rounded-md bg-transparent px-2 text-sm outline-none placeholder:text-ink-3 pointer-coarse:h-10" />
          <Button variant="ghost" size="sm" disabled={!hidden.size} onClick={() => onChange([])}>Show all</Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {groups.map(([schema, list]) => {
            const on = list.filter((t) => !hidden.has(t.id)).length;
            return (
              <section key={schema} className="mb-1.5 last:mb-0">
                <label className="flex h-7 cursor-pointer items-center gap-2 rounded-md px-1.5 text-xs font-semibold hover:bg-hover pointer-coarse:h-10">
                  <Checkbox label={`Show ${schema}`} checked={on === 0 ? false : on === list.length ? true : "indeterminate"} onCheckedChange={() => set(list.map((t) => t.id), on !== list.length)} />
                  <span className="size-2 rounded-[2px]" style={{ background: schemaColor(schemaOrder, schema) }} />{schema}
                </label>
                {list.map((t) => (
                  <label key={t.id} className="flex h-7 cursor-pointer items-center gap-2 rounded-md pl-6 pr-1.5 text-xs hover:bg-hover pointer-coarse:h-10">
                    <Checkbox label={`Show ${t.id}`} checked={!hidden.has(t.id)} onCheckedChange={(v) => set([t.id], v)} />
                    <KindGlyph kind={t.kind} /><span className="truncate">{t.name}</span>
                  </label>
                ))}
              </section>
            );
          })}
          {!groups.length && <p className="p-3 text-center text-xs text-ink-3">No {words.table} matches “{filter}”.</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
