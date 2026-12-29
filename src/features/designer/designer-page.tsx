"use client";
import { Background, BackgroundVariant, Handle, Position, ReactFlow, ReactFlowProvider, useInternalNode, useReactFlow, type Connection, type Edge, type EdgeProps, type Node, type NodeChangeset, type NodeProps } from "@xyflow/react";
import "@xyflow/react/base.css";
import { ArrowUpRight, Braces, FilePlus2, Import, KeyRound, Lock, Maximize, PencilRuler, Plus, Redo2, SquareTerminal, Trash2, TriangleAlert, Undo2, Wand } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { SnapshotGate } from "@/components/db/snapshot-gate";
import { SqlCode } from "@/components/db/sql-code";
import { useTerms } from "@/components/db/terms";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/controls";
import { Confirm, Sheet } from "@/components/ui/dialog";
import { CopyButton, EmptyState, Skeleton } from "@/components/ui/feedback";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";
import { box, End, relationPath } from "@/features/diagram/edges";
import { useMedia } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { homeSchema, indexSnapshot, schemaColor } from "@/shared/derive";
import { addReference, checkDraft, connect, draftSql, EMPTY_DRAFT, importedRelations, importTable, newTable, typesFor, type Draft, type DraftRelation, type DraftTable } from "@/shared/design";
import { plural, shortType } from "@/shared/format";
import { isView, type DatabaseSnapshot } from "@/shared/metadata";
import { dialectOf } from "@/shared/sql";
import { capital, termsFor } from "@/shared/terms";
import { useDesign } from "@/stores/design";
import { arrange } from "./arrange";
import { RelationEditor, TableEditor } from "./editors";

export const WIDTH = 244;
const HEAD = 36, ROW = 26;
export const heightOf = (t: DraftTable) => HEAD + t.columns.length * ROW + 5;
type TableNodeType = Node<{ table: DraftTable; color: string }, "draft">;
type RelationEdgeType = Edge<{ relation: DraftRelation; sourceY: number; targetY: number; optional: boolean; one: boolean; /** The field holds a list of ids. */ list: boolean }, "draft">;
type Selection = { type: "table" | "relation"; id: string } | null;
const Linked = createContext<Set<string>>(new Set());

export function DesignerPage() {
  return (
    <SnapshotGate skeleton={<div className="p-6"><Skeleton className="h-8 w-80 max-w-full" /></div>}>
      {(snapshot, connection) => <ReactFlowProvider key={connection.id}><Designer snapshot={snapshot} connectionId={connection.id} /></ReactFlowProvider>}
    </SnapshotGate>
  );
}

const DraftNode = memo(function DraftNode({ data: { table, color }, selected }: NodeProps<TableNodeType>) {
  const linked = useContext(Linked), words = useTerms();
  const handle = "!size-2.5 !rounded-full !border-2 !border-raised !bg-verdigris opacity-0 transition-opacity group-hover/row:opacity-100 pointer-coarse:opacity-60 [.connecting_&]:opacity-100";
  return (
    <div className={cn("h-full w-full rounded-lg bg-raised shadow-[0_0_0_1px_var(--line-strong),var(--shadow-lift)] transition-shadow", selected && "shadow-[0_0_0_2px_var(--verdigris),var(--shadow-pop)]", table.existing && "shadow-[0_0_0_1px_var(--line)]")}>
      <div className="flex items-center gap-2 rounded-t-lg px-3" style={{ height: HEAD, background: `color-mix(in oklab, ${color} 13%, var(--raised))` }}>
        <span className="h-4 w-1 shrink-0 rounded-full" style={{ background: color }} />
        <span className="min-w-0 truncate text-sm font-semibold">{table.name || <span className="text-danger">No name</span>}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1 text-2xs text-ink-3">{words.schema === "schema" && table.schema}{table.existing && <Lock aria-label="Already in the database" className="size-3" />}</span>
      </div>
      <ul className="border-t border-line">
        {table.columns.map((c) => (
          <li key={c.id} style={{ height: ROW }} className="group/row relative flex items-center gap-1.5 px-3 text-xs">
            <Handle id={c.id} type="target" position={Position.Left} className={cn(handle, "!-left-[5px]")} />
            {c.primary ? <KeyRound aria-label="Primary key" className="size-3.5 shrink-0 text-copper" /> : linked.has(c.id) ? <ArrowUpRight aria-label={capital(words.link)} className="size-3.5 shrink-0 text-verdigris" /> : <span className="flex size-3.5 shrink-0 items-center justify-center"><span className="size-1 rounded-full bg-ink-3/50" /></span>}
            <span className={cn("truncate", c.primary && "font-medium", !c.existing && table.existing && "font-medium text-verdigris")}>{c.name || <span className="text-danger">No name</span>}</span>
            <span className="ml-auto max-w-[8.5rem] shrink-0 truncate pl-2 font-mono text-2xs text-ink-3">{shortType(c.type)}{c.nullable && !c.primary && "?"}</span>
            <Handle id={c.id} type="source" position={Position.Right} className={cn(handle, "!-right-[5px]")} />
          </li>
        ))}
      </ul>
    </div>
  );
});

const DraftEdge = memo(function DraftEdge({ source, target, data, selected }: EdgeProps<RelationEdgeType>) {
  const a = useInternalNode(source), b = useInternalNode(target);
  if (!a || !b || !data) return null;
  const { path, sx, sy, sd, tx, ty, td } = relationPath(box(a), box(b), data.sourceY, data.targetY, 2.5);
  const color = selected ? "var(--verdigris)" : "var(--ink-3)";
  return (
    <g className={selected ? "" : "opacity-70"}>
      <path d={path} fill="none" stroke={color} strokeWidth={selected ? 2 : 1.3} strokeDasharray={data.relation.existing ? "5 4" : undefined} />
      <End x={sx} y={sy} d={sd} many={!data.one} optional color={color} />
      <End x={tx} y={ty} d={td} many={data.list} optional={data.optional} color={color} />
      <path d={path} fill="none" stroke="transparent" strokeWidth={16} className="react-flow__edge-interaction" />
    </g>
  );
});
const nodeTypes = { draft: DraftNode };
const edgeTypes = { draft: DraftEdge };

function Designer({ snapshot, connectionId }: { snapshot: DatabaseSnapshot; connectionId: string }) {
  const dialect = dialectOf(snapshot.engine), mongo = dialect === "mongo", words = termsFor(snapshot.engine);
  const script = mongo ? "script" : "SQL";
  const [ready, setReady] = useState(false);
  useEffect(() => { void Promise.resolve(useDesign.persist.hasHydrated() ? undefined : useDesign.persist.rehydrate()).then(() => setReady(true)); }, []);
  const draft = useDesign((s) => s.drafts[connectionId]) ?? EMPTY_DRAFT;
  const canUndo = useDesign((s) => Boolean(s.past[connectionId]?.length)), canRedo = useDesign((s) => Boolean(s.future[connectionId]?.length));
  const change = useCallback((fn: (d: Draft) => Draft, merge?: string) => useDesign.getState().change(connectionId, fn, merge), [connectionId]);
  const [selection, setSelection] = useState<Selection>(null);
  const [sqlOpen, setSqlOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const flow = useReactFlow<TableNodeType, RelationEdgeType>();
  const { schemaOrder } = indexSnapshot(snapshot);
  const problems = useMemo(() => checkDraft(draft, snapshot), [draft, snapshot]);
  const sql = useMemo(() => draftSql(draft, snapshot), [draft, snapshot]);
  const linked = useMemo(() => new Set(draft.relations.map((r) => r.sourceColumn)), [draft.relations]);

  const toNodes = useCallback((d: Draft): TableNodeType[] => d.tables.map((t) => ({ id: t.id, type: "draft", position: { x: t.x, y: t.y }, width: WIDTH, height: heightOf(t), data: { table: t, color: schemaColor(schemaOrder, t.schema) }, ariaLabel: `${t.schema}.${t.name}` })), [schemaOrder]);
  const [nodes, setNodes] = useState<TableNodeType[]>(() => toNodes(draft));
  const [drawn, setDrawn] = useState<{ draft: Draft; selection: Selection }>({ draft, selection });
  if (drawn.draft !== draft || drawn.selection !== selection) {
    // Keep what React Flow measured, and take everything else from the draft.
    const old = new Map(nodes.map((n) => [n.id, n]));
    setDrawn({ draft, selection });
    setNodes(toNodes(draft).map((n) => ({ ...old.get(n.id), ...n, selected: selection?.type === "table" && selection.id === n.id })));
  }
  const onNodesChange = useCallback((c: NodeChangeset<TableNodeType>) => setNodes((n) => c.applyTo(n)), []);
  const edges = useMemo((): RelationEdgeType[] => {
    const tables = new Map(draft.tables.map((t) => [t.id, t]));
    const offset = (t: DraftTable, column: string) => HEAD + 1 + (t.columns.findIndex((c) => c.id === column) + 0.5) * ROW;
    return draft.relations.flatMap((r) => {
      const a = tables.get(r.source), b = tables.get(r.target), c = a?.columns.find((x) => x.id === r.sourceColumn);
      if (!a || !b || !c || !b.columns.some((x) => x.id === r.targetColumn)) return [];
      const one = c.unique || (c.primary && a.columns.filter((x) => x.primary).length === 1);
      return [{ id: r.id, type: "draft", source: r.source, target: r.target, selected: selection?.type === "relation" && selection.id === r.id, data: { relation: r, sourceY: offset(a, r.sourceColumn), targetY: offset(b, r.targetColumn), optional: c.nullable, one, list: mongo && c.type.endsWith("[]") } }];
    });
  }, [draft, selection, mongo]);

  // The panel floats over the canvas, so fit into what it leaves free.
  const panel = selection !== null, wide = useMedia("(min-width: 768px)");
  const fit = useCallback((withPanel = panel) => requestAnimationFrame(() => requestAnimationFrame(() => void flow.fitView({ padding: { top: "48px", left: "48px", right: withPanel && wide ? "432px" : "48px", bottom: withPanel && !wide ? "62%" : "48px" }, maxZoom: 1, duration: 350 }))), [flow, panel, wide]);
  const fitOnce = useRef(false);
  useEffect(() => { if (!ready || fitOnce.current) return; fitOnce.current = true; if (useDesign.getState().drafts[connectionId]?.tables.length) fit(); }, [ready, connectionId, fit]);

  const addTable = () => {
    const el = document.querySelector("#designer-canvas")!.getBoundingClientRect();
    const center = flow.screenToFlowPosition({ x: el.left + el.width * 0.38, y: el.top + el.height * 0.3 });
    // Step aside until the new table covers nothing.
    while (draft.tables.some((t) => Math.abs(t.x - center.x) < WIDTH + 20 && Math.abs(t.y - center.y) < Math.max(140, heightOf(t)))) center.x += 60;
    const schema = draft.tables.findLast((t) => !t.existing)?.schema ?? snapshot.schemas.find((s) => s.name === homeSchema(snapshot))?.name ?? snapshot.schemas[0]?.name ?? homeSchema(snapshot);
    const table = newTable(draft, schema, { x: Math.round(center.x), y: Math.round(center.y) }, dialect);
    change((d) => ({ ...d, tables: [...d.tables, table] }));
    setSelection({ type: "table", id: table.id });
    fit(true);
  };
  const layout = async (next: Draft = draft) => {
    const placed = await arrange(next, heightOf, WIDTH);
    change((d) => ({ ...d, tables: d.tables.map((t) => ({ ...t, ...placed[t.id] })) }), "import");
    fit();
  };
  const removeSelected = useCallback(() => {
    if (!selection) return;
    if (selection.type === "table") change((d) => ({ tables: d.tables.filter((t) => t.id !== selection.id), relations: d.relations.filter((r) => r.source !== selection.id && r.target !== selection.id) }));
    else change((d) => ({ ...d, relations: d.relations.filter((r) => r.id !== selection.id || r.existing) }));
    setSelection(null);
  }, [selection, change, setSelection]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea,select,[contenteditable],[role=dialog]")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); const s = useDesign.getState(); if (e.shiftKey) s.redo(connectionId); else s.undo(connectionId); }
      if (e.key === "Delete" || e.key === "Backspace") removeSelected();
      if (e.key === "Escape") setSelection(null);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [connectionId, removeSelected]);

  if (!ready) return null;
  const table = selection?.type === "table" ? draft.tables.find((t) => t.id === selection.id) : undefined;
  const relation = selection?.type === "relation" ? draft.relations.find((r) => r.id === selection.id) : undefined;
  const empty = !draft.tables.length, playground = mongo ? "Playground" : "SQL Playground";
  const importer = (trigger: ReactNode) => <ImportTables snapshot={snapshot} draft={draft} trigger={trigger} onImport={(next) => { change(() => next, "import"); void layout(next); }} />;

  return (
    <Linked.Provider value={linked}>
      <div className="flex h-full flex-col">
        <div className="flex h-12 shrink-0 items-center gap-1.5 border-b border-line px-3">
          <h1 className="mr-2 text-base font-semibold max-md:sr-only">Schema Designer</h1>
          <Button size="sm" onClick={addTable}><Plus /> {capital(words.table)}</Button>
          {importer(<Button size="sm"><Import /> <span className="max-sm:hidden">Bring in existing</span><span className="sm:hidden">Import</span></Button>)}
          <span className="mx-1 h-5 w-px bg-line max-sm:hidden" />
          <Tooltip label="Undo" keys={["mod", "Z"]}><Button variant="ghost" size="icon-sm" aria-label="Undo" disabled={!canUndo} onClick={() => useDesign.getState().undo(connectionId)}><Undo2 /></Button></Tooltip>
          <Tooltip label="Redo" keys={["mod", "⇧", "Z"]}><Button variant="ghost" size="icon-sm" className="max-sm:hidden" aria-label="Redo" disabled={!canRedo} onClick={() => useDesign.getState().redo(connectionId)}><Redo2 /></Button></Tooltip>
          <Tooltip label="Tidy the layout"><Button variant="ghost" size="icon-sm" className="max-sm:hidden" aria-label="Tidy the layout" disabled={empty} onClick={() => void layout()}><Wand /></Button></Tooltip>
          <Tooltip label="Fit everything"><Button variant="ghost" size="icon-sm" className="max-sm:hidden" aria-label="Fit everything" disabled={empty} onClick={() => fit()}><Maximize /></Button></Tooltip>
          <Tooltip label="Clear the draft"><Button variant="ghost" size="icon-sm" aria-label="Clear the draft" disabled={empty} onClick={() => setClearing(true)}><Trash2 /></Button></Tooltip>
          <Button size="sm" variant="primary" className="ml-auto" disabled={empty} onClick={() => setSqlOpen(true)}><Braces /> {mongo ? "Script" : "SQL"}{problems.length > 0 && <span className="tnum ml-0.5 rounded-sm bg-canvas/20 px-1 text-2xs">{problems.length} to fix</span>}</Button>
        </div>
        <div id="designer-canvas" className={cn("relative min-h-0 flex-1 overflow-hidden bg-canvas", connecting && "connecting")}>
          <ReactFlow
            nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onNodeClick={(_, n) => setSelection({ type: "table", id: n.id })} onEdgeClick={(_, e) => setSelection({ type: "relation", id: e.id })} onPaneClick={() => setSelection(null)}
            onNodeDragStop={(_, __, moved) => { const at = new Map(moved.map((n) => [n.id, n.position])); change((d) => ({ ...d, tables: d.tables.map((t) => (at.has(t.id) ? { ...t, x: Math.round(at.get(t.id)!.x), y: Math.round(at.get(t.id)!.y) } : t)) })); }}
            onConnectStart={() => setConnecting(true)} onConnectEnd={() => setConnecting(false)}
            onConnect={(c: Connection) => c.sourceHandle && c.targetHandle && change((d) => connect(d, { table: c.source, column: c.sourceHandle! }, { table: c.target, column: c.targetHandle! }, dialect))}
            connectionLineStyle={{ stroke: "var(--verdigris)", strokeWidth: 2 }} edgesFocusable={false} deleteKeyCode={null} zoomOnDoubleClick={false} minZoom={0.15} maxZoom={1.8} attributionPosition="bottom-left" aria-label="Schema canvas"
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1} />
          </ReactFlow>
          {empty && (
            <EmptyState className="absolute inset-0" icon={<PencilRuler />} title={`Sketch ${words.tables} before you create them`}
              action={<><Button variant="primary" onClick={addTable}><FilePlus2 /> New {words.table}</Button>{importer(<Button><Import /> Bring in existing {words.tables}</Button>)}</>}>
              Draw {words.tables} and relationships here, then copy the {script}. Nothing touches the database until you run it.
            </EmptyState>
          )}
          <AnimatePresence>
            {(table || relation) && (
              <motion.aside key={selection!.id} aria-label={table ? `Edit ${words.table}` : "Edit relationship"} initial={{ opacity: 0, x: 14 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
                className="absolute z-20 flex flex-col overflow-hidden bg-raised shadow-pop max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[62%] max-md:rounded-t-xl md:bottom-3 md:right-3 md:top-3 md:w-[372px] md:rounded-xl">
                {table && <TableEditor table={table} draft={draft} dialect={dialect} types={typesFor(snapshot)} schemas={snapshot.schemas.map((s) => s.name)} problems={problems.filter((p) => p.tableId === table.id)} change={change} onClose={() => setSelection(null)} onRemove={removeSelected} onSelectRelation={(id) => setSelection({ type: "relation", id })}
                  onReference={(target) => change((d) => addReference(d, table.id, target))} />}
                {relation && <RelationEditor relation={relation} draft={draft} dialect={dialect} change={change} onClose={() => setSelection(null)} onRemove={removeSelected} />}
              </motion.aside>
            )}
          </AnimatePresence>
        </div>
      </div>
      <Sheet open={sqlOpen} onOpenChange={setSqlOpen} title={`${capital(script)} for this draft`} className="sm:w-[34rem]">
        <div className="flex flex-col gap-4 p-4">
          {problems.length > 0 && (
            <div className="rounded-lg bg-warn-soft p-3 text-sm">
              <p className="flex items-center gap-2 font-medium text-warn"><TriangleAlert className="size-4" /> {plural(problems.length, "thing")} to fix first</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5">{problems.map((p, i) => <li key={i}>{p.tableId ? <button type="button" className="text-left hover:underline" onClick={() => { setSelection({ type: "table", id: p.tableId! }); setSqlOpen(false); }}>{p.text}</button> : p.text}</li>)}</ul>
            </div>
          )}
          {sql ? (
            <>
              <div className="flex flex-wrap gap-2">
                {problems.length ? <Button size="sm" variant="primary" disabled><SquareTerminal /> Open in {playground}</Button> : <Button asChild size="sm" variant="primary"><Link href={`/db/${connectionId}/sql?${new URLSearchParams({ new: "1", sql })}`}><SquareTerminal /> Open in {playground}</Link></Button>}
                <CopyButton value={sql} label={`Copy ${script}`} showLabel variant="secondary" />
              </div>
              <SqlCode sql={sql} className="rounded-lg border border-line bg-canvas p-4" />
            </>
          ) : <p className="text-sm text-ink-2">Everything here is already in the database. Add a {words.table}, {words.column} or relationship to get {mongo ? "a script" : "SQL"}.</p>}
        </div>
      </Sheet>
      <Confirm open={clearing} onOpenChange={setClearing} title="Clear this draft?" description={`${capital(words.tables)} you brought in stay in the database. You can undo this.`} confirmLabel="Clear draft" onConfirm={() => { change(() => EMPTY_DRAFT); setSelection(null); setClearing(false); toast("Draft cleared", { action: { label: "Undo", onClick: () => useDesign.getState().undo(connectionId) } }); }} />
    </Linked.Provider>
  );
}

function ImportTables({ snapshot, draft, onImport, trigger }: { snapshot: DatabaseSnapshot; draft: Draft; onImport: (draft: Draft) => void; trigger: ReactNode }) {
  const words = termsFor(snapshot.engine);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const have = new Set(draft.tables.map((t) => t.id));
  const list = snapshot.tables.filter((t) => !isView(t.kind) && !have.has(t.id));
  const shown = list.filter((t) => t.id.toLowerCase().includes(filter.trim().toLowerCase()));
  const toggle = (id: string) => setPicked((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });
  const add = () => {
    const tables = [...draft.tables, ...list.filter((t) => picked.has(t.id)).map((t) => importTable(t, { x: 0, y: 0 }))];
    const next = { ...draft, tables };
    onImport({ ...next, relations: [...draft.relations, ...importedRelations(snapshot, next)] });
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={(v) => { setOpen(v); if (v) { setPicked(new Set()); setFilter(""); } }}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" className="flex max-h-[min(26rem,var(--radix-popover-content-available-height))] w-72 flex-col p-0">
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Filter ${words.tables}`} aria-label={`Filter ${words.tables}`} className="h-10 shrink-0 border-b border-line bg-transparent px-3 text-sm outline-none placeholder:text-ink-3" />
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {shown.map((t) => <label key={t.id} className="flex h-7 cursor-pointer items-center gap-2 rounded-md px-1.5 text-xs hover:bg-hover pointer-coarse:h-10"><Checkbox label={t.id} checked={picked.has(t.id)} onCheckedChange={() => toggle(t.id)} /><span className="truncate"><span className="text-ink-3">{t.schema}.</span>{t.name}</span></label>)}
          {!shown.length && <p className="p-3 text-center text-xs text-ink-3">{list.length ? `No ${words.table} matches.` : `Every ${words.table} is already here.`}</p>}
        </div>
        <div className="border-t border-line p-2"><Button size="sm" variant="primary" className="w-full" disabled={!picked.size} onClick={add}>{picked.size ? `Add ${plural(picked.size, words.table)}` : `Choose ${words.tables}`}</Button></div>
      </PopoverContent>
    </Popover>
  );
}
