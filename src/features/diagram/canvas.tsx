"use client";
import { Background, BackgroundVariant, MiniMap, ReactFlow, useReactFlow, useViewportStore, type NodeChangeset, type ReactFlowProps } from "@xyflow/react";
import "@xyflow/react/base.css";
import { useReducedMotion } from "motion/react";
import { CircleQuestionMark, Maximize, Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { useTerms } from "@/components/db/terms";
import { Button } from "@/components/ui/button";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";
import { useIsPhone } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { useDiagram, type Picked } from "@/stores/diagram";
import { EdgeDefs, LinkEdge, RelationEdge } from "./edges";
import { layout } from "./layout";
import type { LayoutOptions } from "./layout-graph";
import { regionsFor, type DiagramEdge, type DiagramNode } from "./model";
import { RegionNode, SchemaNode, TableNode } from "./nodes";

const nodeTypes = { table: TableNode, schema: SchemaNode, region: RegionNode };
const edgeTypes = { relation: RelationEdge, link: LinkEdge };

export type Graph = { key: string; nodes: DiagramNode[]; edges: DiagramEdge[]; options: LayoutOptions };
type Scene = Graph & { epoch: number };

/** Set by the canvas so search and side panels can move the camera. */
export type CameraApi = { center: (id: string) => void; fit: () => void };

const NONE: Record<string, { x: number; y: number }> = {};

export function Canvas({ graph, storageKey, regions, onExpand, cameraRef, panelOpen, children }: {
  graph: Graph; storageKey: string | null; regions: boolean; onExpand: (id: string) => void;
  cameraRef: React.RefObject<CameraApi | null>; panelOpen: boolean; children?: ReactNode;
}) {
  const words = useTerms();
  const [scene, setScene] = useState<Scene | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [settling, setSettling] = useState(false);
  const flow = useReactFlow<DiagramNode, DiagramEdge>();
  const calm = useReducedMotion();
  const phone = useIsPhone();
  const far = useViewportStore((s) => s.transform[2] < 0.38);
  const place = useDiagram((s) => s.place);
  // Only its presence matters here: resetting it must trigger a fresh layout.
  const customised = useDiagram((s) => (storageKey ? Boolean(s.positions[storageKey]) : false));
  const picked = useDiagram((s) => s.picked);
  const epoch = useRef(0);
  const panel = useRef(panelOpen);
  useEffect(() => { panel.current = panelOpen; }, [panelOpen]);

  const fit = useCallback(() => {
    const wide = innerWidth >= 768;
    void flow.fitView({
      duration: calm ? 0 : 420, maxZoom: 1.05,
      padding: { top: wide ? "64px" : "68px", bottom: "56px", left: wide ? "40px" : "16px", right: wide && panel.current ? "372px" : wide ? "40px" : "16px" },
    });
  }, [flow, calm]);

  /** A phone or upright tablet often can't show a whole database legibly, so it opens on the best connected table instead. */
  const open = useCallback(() => {
    const all = flow.getNodesBounds(flow.getNodes());
    const legible = Math.min((innerWidth - 60) / all.width, (innerHeight - 260) / all.height) >= 0.55;
    if (innerWidth >= 1024 || legible) return fit();
    const links = new Map<string, number>();
    for (const e of graph.edges) for (const id of [e.source, e.target]) links.set(id, (links.get(id) ?? 0) + 1);
    const hub = [...links].reduce<[string, number]>((a, b) => (b[1] > a[1] ? b : a), ["", 0])[0];
    const node = flow.getNode(hub);
    if (!node) return fit();
    void flow.setCenter(node.position.x + (node.width ?? 0) / 2, node.position.y + (node.height ?? 0) / 2, { zoom: innerWidth >= 768 ? 0.8 : 0.62, duration: calm ? 0 : 420 });
  }, [flow, calm, fit, graph]);

  const center = useCallback((id: string) => {
    const node = flow.getNode(id);
    if (!node) return;
    const wide = innerWidth >= 768;
    const zoom = Math.max(flow.getZoom(), 0.85);
    // Keep the table clear of the details panel: on the left of it, or above it on a phone.
    const x = node.position.x + (node.width ?? 0) / 2 + (wide ? 166 / zoom : 0);
    const y = node.position.y + (node.height ?? 0) / 2 + (wide ? 0 : 150 / zoom);
    void flow.setCenter(x, y, { zoom, duration: calm ? 0 : 520 });
  }, [flow, calm]);
  useEffect(() => { cameraRef.current = { center, fit }; }, [cameraRef, center, fit]);

  useEffect(() => {
    let stale = false;
    layout(graph.key, graph.nodes, graph.edges, graph.options).then(
      ({ positions: auto, routes }) => {
        if (stale) return;
        const saved = (storageKey && useDiagram.getState().positions[storageKey]) || NONE;
        const nodes = graph.nodes.map((n) => ({ ...n, position: saved[n.id] ?? auto[n.id] ?? { x: 0, y: 0 } }));
        // The first scene sweeps in from left to right; later ones glide to their new places.
        const order = [...nodes].sort((a, b) => a.position.x - b.position.x);
        const step = Math.min(22, 420 / Math.max(order.length, 1));
        const delay = new Map(order.map((n, i) => [n.id, `${Math.round(i * step)}ms`]));
        epoch.current++;
        setFailed(false);
        setSettling(epoch.current > 1);
        setScene({
          ...graph, epoch: epoch.current,
          edges: graph.edges.map((e) => ({ ...e, data: { ...e.data, route: routes[e.id] } }) as DiagramEdge),
          // Sizes are known, so telling React Flow they are measured saves a state update per table scrolled into view.
          nodes: nodes.map((n) => ({ ...n, measured: { width: n.width, height: n.height }, style: { "--delay": delay.get(n.id) } as CSSProperties })),
        });
        requestAnimationFrame(() => requestAnimationFrame(() => !stale && open()));
      },
      () => !stale && setFailed(true),
    );
    return () => { stale = true; };
  }, [graph, storageKey, customised, attempt, open]);

  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => setSettling(false), 420);
    return () => clearTimeout(timer);
  }, [settling, scene?.epoch]);

  const nodes = useMemo(() => (scene ? (regions ? [...regionsFor(scene.nodes), ...scene.nodes] : scene.nodes) : []), [scene, regions]);
  const onNodesChange = useCallback((changes: NodeChangeset<DiagramNode>) => setScene((s) => {
    if (!s) return s;
    const nodes = changes.applyTo(s.nodes);
    return nodes.length === s.nodes.length && nodes.every((n, i) => n === s.nodes[i]) ? s : { ...s, nodes };
  }), []);

  const pick = (next: Picked) => useDiagram.getState().pick(next);
  /** Slides the canvas just enough that the details panel doesn't cover what was picked. */
  const uncover = (el: Element | null) => {
    const frame = el?.closest(".react-flow")?.getBoundingClientRect();
    const box = el?.getBoundingClientRect();
    if (!frame || !box) return;
    const wide = innerWidth >= 768;
    const over = wide ? box.right - (frame.right - 364) : box.bottom - (frame.top + frame.height * 0.46);
    if (over <= 0) return;
    const { x, y, zoom } = flow.getViewport();
    void flow.setViewport({ x: wide ? x - over : x, y: wide ? y : y - over, zoom }, { duration: calm ? 0 : 320 });
  };
  const pickNode = (id: string) => pick(id.startsWith("schema:") ? { type: "schema", id: id.slice(7) } : { type: "table", id });

  // A short pause before highlighting, so crossing the canvas doesn't make it flicker.
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hover = (target: Picked) => {
    clearTimeout(hoverTimer.current);
    if (picked) return;
    hoverTimer.current = setTimeout(() => useDiagram.getState().hover(target), target ? 140 : 60);
  };
  useEffect(() => () => clearTimeout(hoverTimer.current), []);

  const onKeyDown = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (e.key === "Escape") pick(null);
    if (e.key !== "Enter" && e.key !== " ") return;
    const id = el.classList.contains("react-flow__node") && el.dataset.id;
    if (id) { e.preventDefault(); pickNode(id); uncover(el); }
  };

  // React Flow hands these to every node and edge, so a new identity would re-render them all.
  const latest = useRef({ pickNode, uncover, hover, onExpand, storageKey });
  useEffect(() => { latest.current = { pickNode, uncover, hover, onExpand, storageKey }; });
  const handlers = useMemo((): Pick<ReactFlowProps<DiagramNode, DiagramEdge>, "onNodeClick" | "onEdgeClick" | "onPaneClick" | "onNodeMouseEnter" | "onNodeMouseLeave" | "onEdgeMouseEnter" | "onEdgeMouseLeave" | "onNodeDragStop"> => ({
    onNodeClick: (e, node) => {
      const now = latest.current, el = e.target as HTMLElement, expand = el.closest<HTMLElement>("[data-expand]")?.dataset.expand;
      if (expand) return now.onExpand(expand);
      now.pickNode(node.id);
      now.uncover(el.closest(".react-flow__node"));
    },
    onEdgeClick: (_, edge) => {
      const relation = edge.type === "relation" ? edge.id : edge.type === "link" ? edge.data?.relationId : undefined;
      if (relation) useDiagram.getState().pick({ type: "relation", id: relation });
    },
    onPaneClick: () => useDiagram.getState().pick(null),
    onNodeMouseEnter: (_, node) => { if (node.type === "table") latest.current.hover({ type: "table", id: node.id }); },
    onNodeMouseLeave: () => latest.current.hover(null),
    onEdgeMouseEnter: (_, edge) => { if (edge.type === "relation") latest.current.hover({ type: "relation", id: edge.id }); },
    onEdgeMouseLeave: () => latest.current.hover(null),
    onNodeDragStop: (_, __, dragged) => { const key = latest.current.storageKey; if (key) place(key, Object.fromEntries(dragged.map((n) => [n.id, n.position]))); },
  }), [place]);

  if (failed) return <ErrorState className="h-full" title="The layout couldn't be computed" onRetry={() => setAttempt((n) => n + 1)}>Try again, or hide some {words.tables} first.</ErrorState>;

  return (
    <div className={cn("absolute inset-0", far && "lod-far", scene?.epoch === 1 && "diagram-intro", settling && "diagram-settle")} onKeyDown={onKeyDown}>
      <EdgeDefs />
      <ReactFlow
        nodes={nodes}
        edges={scene?.edges ?? []}
        onNodesChange={onNodesChange}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        {...handlers}
        nodesConnectable={false}
        edgesFocusable={false}
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        minZoom={0.05}
        maxZoom={2}
        onlyRenderVisibleElements={(scene?.nodes.length ?? 0) > 120}
        attributionPosition={phone ? "bottom-right" : "bottom-center"}
        aria-label="Database diagram"
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1} />
        {(scene?.nodes.length ?? 0) > 14 && (
          <MiniMap
            pannable zoomable position="bottom-right" aria-label="Diagram overview"
            className="!m-3 hidden overflow-hidden rounded-lg shadow-[0_0_0_1px_var(--line)] lg:block"
            style={{ width: 168, height: 112 }}
            nodeColor={(n: DiagramNode) => (n.type === "region" ? "transparent" : n.data.color)}
            nodeBorderRadius={6}
          />
        )}
      </ReactFlow>
      {!scene && <CanvasSkeleton />}
      <CameraControls onFit={fit} />
      {children}
    </div>
  );
}

export function CanvasSkeleton() {
  return (
    <div className="absolute inset-0 flex items-center justify-center" role="status" aria-label="Laying out the diagram">
      <div className="grid grid-cols-2 gap-x-16 gap-y-8 opacity-80 md:grid-cols-4">
        {[92, 140, 74, 118, 128, 84, 150, 96].map((h, i) => <div key={i} style={{ height: h }} className={cn("w-36", i > 3 && "max-md:hidden")}><Skeleton className="h-full rounded-lg" /></div>)}
      </div>
    </div>
  );
}

function CameraControls({ onFit }: { onFit: () => void }) {
  const flow = useReactFlow();
  const zoom = useViewportStore((s) => Math.round(s.transform[2] * 100));
  return (
    <div className="absolute bottom-3 left-3 z-10 flex items-center rounded-lg bg-raised p-0.5 shadow-[0_0_0_1px_var(--line),var(--shadow-lift)]">
      <Tooltip label="Zoom out" side="top"><Button variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => void flow.zoomOut({ duration: 160 })}><Minus /></Button></Tooltip>
      <Tooltip label="Reset to 100%" side="top"><button type="button" onClick={() => void flow.zoomTo(1, { duration: 200 })} className="tnum h-7 w-11 rounded-md text-center text-xs text-ink-2 hover:bg-hover hover:text-ink">{zoom}%</button></Tooltip>
      <Tooltip label="Zoom in" side="top"><Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => void flow.zoomIn({ duration: 160 })}><Plus /></Button></Tooltip>
      <span className="mx-0.5 h-4 w-px bg-line" />
      <Tooltip label="Fit everything" side="top"><Button variant="ghost" size="icon-sm" aria-label="Fit everything" onClick={onFit}><Maximize /></Button></Tooltip>
      <Popover>
        <Tooltip label="What the lines mean" side="top"><PopoverTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="What the lines mean"><CircleQuestionMark /></Button></PopoverTrigger></Tooltip>
        <PopoverContent side="top" align="start" className="w-64"><Legend /></PopoverContent>
      </Popover>
    </div>
  );
}

function Legend() {
  const words = useTerms();
  const row = (label: string, art: ReactNode) => (
    <li className="flex items-center gap-3 text-xs text-ink-2"><svg width="44" height="14" viewBox="0 0 44 14" fill="none" stroke="var(--ink-2)" strokeWidth="1.4" className="shrink-0">{art}</svg>{label}</li>
  );
  return (
    <ul className="flex flex-col gap-2">
      {row(`Many ${words.rows} on this side`, <path d="M0 2l10 5-10 5M0 7h44" />)}
      {row(`Exactly one ${words.row}`, <path d="M0 7h44M6 2v10M11 2v10" />)}
      {row(`None, or one ${words.row}`, <><path d="M0 7h44M6 2v10" /><circle cx="13" cy="7" r="3" fill="var(--raised)" /></>)}
      {row("A view reads from this", <path d="M0 7h44" strokeDasharray="5 4" />)}
    </ul>
  );
}
