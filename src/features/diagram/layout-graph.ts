import type { ElkExtendedEdge, ElkNode, ElkPort } from "elkjs/lib/elk-api";
import { rowOffset, type DiagramEdge, type DiagramNode } from "./model";

export type LayoutOptions = { direction: "RIGHT" | "DOWN"; group: boolean; spacing: number; gap?: number };
export type Point = { x: number; y: number };
/** `points` run from the referencing table to the referenced one. */
export type Route = { points: Point[]; curved: boolean; from: Point; to: Point };
export type Layout = { positions: Record<string, Point>; routes: Record<string, Route> };

const LARGE = 160;
/** Above this, one layered drawing sprawls. Tables are drawn in clusters instead, and the clusters packed together. */
export const PACKED = 60;
const CLUSTER = 26;

/** Merges tables that are linked, busiest hubs last, until a cluster is full. Hubs would otherwise pull everything together. */
export function clusters(ids: string[], links: { source: string; target: string }[]): string[][] {
  const root = new Map(ids.map((id) => [id, id])), size = new Map(ids.map((id) => [id, 1])), degree = new Map<string, number>();
  const own = links.filter((l) => l.source !== l.target && root.has(l.source) && root.has(l.target));
  for (const l of own) for (const id of [l.source, l.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const find = (id: string): string => { let at = id; while (root.get(at) !== at) { root.set(at, root.get(root.get(at)!)!); at = root.get(at)!; } return at; };
  const weight = (l: { source: string; target: string }) => degree.get(l.source)! * degree.get(l.target)!;
  for (const l of own.map((l) => ({ l, w: weight(l) })).sort((a, b) => a.w - b.w).map(({ l }) => l)) {
    const a = find(l.source), b = find(l.target);
    if (a === b || size.get(a)! + size.get(b)! > CLUSTER) continue;
    root.set(b, a);
    size.set(a, size.get(a)! + size.get(b)!);
  }
  return [...Map.groupBy(ids, find).values()].sort((a, b) => b.length - a.length);
}

/** Every line gets a port at its own column's row, so ELK routes from row to row and around other tables. */
export function toElk(nodes: DiagramNode[], edges: DiagramEdge[], { direction, group, spacing, gap = 84 }: LayoutOptions): ElkNode {
  const large = nodes.length > LARGE;
  const curved = !edges.some((e) => e.type === "relation");
  const base: Record<string, string> = {
    "elk.algorithm": "layered",
    "elk.direction": direction,
    "elk.edgeRouting": curved ? "SPLINES" : "ORTHOGONAL",
    "elk.spacing.nodeNode": String(spacing),
    "elk.spacing.edgeNode": "18",
    "elk.spacing.edgeEdge": "9",
    "elk.spacing.componentComponent": String(Math.round(spacing * 1.5)),
    "elk.layered.spacing.nodeNodeBetweenLayers": String(gap),
    "elk.layered.spacing.edgeNodeBetweenLayers": "26",
    "elk.layered.spacing.edgeEdgeBetweenLayers": "9",
    "elk.layered.nodePlacement.strategy": large ? "BRANDES_KOEPF" : "NETWORK_SIMPLEX",
    "elk.layered.thoroughness": large ? "3" : "12",
    "elk.aspectRatio": "1.5",
  };
  const ports = new Map<string, Map<string, ElkPort>>();
  const boxes = new Map(nodes.map((n) => [n.id, n]));
  const port = (nodeId: string, column: string | null, side: "EAST" | "WEST") => {
    const node = boxes.get(nodeId)!;
    const id = `${nodeId}\u0000${side}\u0000${column ?? ""}`;
    const own = ports.get(nodeId) ?? new Map<string, ElkPort>();
    const y = column === null ? node.height! / 2 : rowOffset(node, column);
    own.set(id, { id, x: side === "EAST" ? node.width! : 0, y, width: 0, height: 0, layoutOptions: { "elk.port.side": side } });
    ports.set(nodeId, own);
    return id;
  };

  const elkEdges: ElkExtendedEdge[] = [];
  for (const e of edges) {
    if (e.source === e.target || !boxes.has(e.source) || !boxes.has(e.target)) continue;
    const relation = e.type === "relation" ? e.data!.relation : null;
    // Referenced tables come first, so the diagram reads from parents to children.
    const sources = relation ? [port(e.target, relation.targetColumns[0], "EAST")] : [e.target];
    const targets = relation ? [port(e.source, relation.sourceColumns[0], "WEST")] : [e.source];
    elkEdges.push({ id: e.id, sources, targets });
  }
  const child = (n: DiagramNode): ElkNode => {
    const own = ports.get(n.id);
    return { id: n.id, width: n.width, height: n.height, ...(own ? { ports: [...own.values()], layoutOptions: { "elk.portConstraints": "FIXED_POS" } } : {}) };
  };
  if (nodes.length > PACKED) return packed(nodes, edges, elkEdges, child, base, group);
  const groups = group ? [...Map.groupBy(nodes, (n) => (n.type === "table" ? n.data.table.schema : ""))] : null;
  return {
    id: "root",
    layoutOptions: { ...base, "elk.json.edgeCoords": "ROOT", "elk.json.shapeCoords": "ROOT", ...(groups ? { "elk.hierarchyHandling": "INCLUDE_CHILDREN" } : {}) },
    children: groups
      ? groups.map(([name, members]) => ({ id: `group:${name}`, layoutOptions: { ...base, "elk.padding": "[top=22,left=22,bottom=22,right=22]" }, children: members.map(child) }))
      : nodes.map(child),
    edges: elkEdges,
  };
}

function packed(nodes: DiagramNode[], edges: DiagramEdge[], elkEdges: ElkExtendedEdge[], child: (n: DiagramNode) => ElkNode, base: Record<string, string>, group: boolean): ElkNode {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const leaf = new Map<string, string>();
  const tight = {
    ...base, "elk.spacing.nodeNode": "16", "elk.spacing.edgeNode": "10", "elk.spacing.edgeEdge": "6", "elk.spacing.componentComponent": "24", "elk.layered.spacing.nodeNodeBetweenLayers": "56",
    "elk.layered.spacing.edgeNodeBetweenLayers": "16", "elk.layered.spacing.edgeEdgeBetweenLayers": "6", "elk.padding": "[top=0,left=0,bottom=0,right=0]",
  };
  const pack = (gap: number, pad: number, ratio = "1.55") => ({ "elk.algorithm": "rectpacking", "elk.aspectRatio": ratio, "elk.spacing.nodeNode": String(gap), "elk.padding": `[top=${pad},left=${pad},bottom=${pad},right=${pad}]` });
  const inside = (name: string, ids: string[]): ElkNode[] => {
    const parts = clusters(ids, edges);
    const alone = parts.filter((p) => p.length === 1).flat(), linked = parts.filter((p) => p.length > 1);
    const drawn: ElkNode[] = linked.map((p, i) => {
      const id = `cluster:${name}:${i}`;
      for (const t of p) leaf.set(t, id);
      return { id, layoutOptions: tight, children: p.map((t) => child(byId.get(t)!)) };
    });
    if (alone.length) drawn.push({ id: `cluster:${name}:alone`, layoutOptions: pack(16, 0, "1.2"), children: alone.map((t) => ({ id: t, width: byId.get(t)!.width, height: byId.get(t)!.height })) });
    return drawn;
  };
  const groups = group ? [...Map.groupBy(nodes, (n) => (n.type === "table" ? n.data.table.schema : ""))] : null;
  const children = groups
    ? groups.map(([name, members]): ElkNode => ({ id: `group:${name}`, layoutOptions: pack(44, 26, "1.3"), children: inside(name, members.map((n) => n.id)) }))
    : inside("all", nodes.map((n) => n.id));
  // Only lines inside a cluster are routed. The rest are drawn straight across, faintly.
  const ends = new Map(edges.map((e) => [e.id, e]));
  const routed = Map.groupBy(elkEdges.filter((e) => { const { source, target } = ends.get(e.id)!; return leaf.has(source) && leaf.get(source) === leaf.get(target); }), (e) => leaf.get(ends.get(e.id)!.source)!);
  const attach = (n: ElkNode): ElkNode => ({ ...n, ...(routed.has(n.id) ? { edges: routed.get(n.id) } : {}), ...(n.children && !routed.has(n.id) ? { children: n.children.map(attach) } : {}) });
  return { id: "root", layoutOptions: { ...pack(group ? 72 : 58, 0), "elk.json.edgeCoords": "ROOT", "elk.json.shapeCoords": "ROOT", "elk.hierarchyHandling": "SEPARATE_CHILDREN" }, children: children.map(attach) };
}

export function fromElk(root: ElkNode, edges: DiagramEdge[]): Layout {
  const positions: Record<string, Point> = {};
  const walk = (node: ElkNode) => {
    for (const c of node.children ?? []) {
      if (c.children?.length) walk(c);
      else positions[c.id] = { x: c.x ?? 0, y: c.y ?? 0 };
    }
  };
  walk(root);
  const curved = !edges.some((e) => e.type === "relation");
  const ends = new Map(edges.map((e) => [e.id, e]));
  const routes: Record<string, Route> = {};
  const collect = (node: ElkNode) => {
    for (const e of (node.edges ?? []) as ElkExtendedEdge[]) {
      const section = e.sections?.[0];
      const edge = ends.get(e.id);
      if (!section || !edge || (e.sections?.length ?? 0) > 1) continue;
      const points = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map(({ x, y }) => ({ x, y })).reverse();
      routes[e.id] = { points, curved, from: positions[edge.source], to: positions[edge.target] };
    }
    node.children?.forEach(collect);
  };
  collect(root);
  return { positions, routes };
}

/** Right-angled lines with softened corners. */
export function roundedPath(points: Point[], radius = 9): string {
  let d = `M${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    const before = Math.hypot(b.x - a.x, b.y - a.y), after = Math.hypot(c.x - b.x, c.y - b.y);
    const r = Math.min(radius, before / 2, after / 2);
    if (r < 0.5) { d += `L${b.x} ${b.y}`; continue; }
    d += `L${b.x + ((a.x - b.x) / before) * r} ${b.y + ((a.y - b.y) / before) * r}Q${b.x} ${b.y} ${b.x + ((c.x - b.x) / after) * r} ${b.y + ((c.y - b.y) / after) * r}`;
  }
  const end = points[points.length - 1];
  return `${d}L${end.x} ${end.y}`;
}

/** ELK returns splines as a start point followed by cubic control points in threes. */
export function splinePath(points: Point[]): string {
  const [start, ...rest] = points;
  let d = `M${start.x} ${start.y}`;
  let i = 0;
  for (; i + 2 < rest.length; i += 3) d += `C${rest[i].x} ${rest[i].y} ${rest[i + 1].x} ${rest[i + 1].y} ${rest[i + 2].x} ${rest[i + 2].y}`;
  if (rest.length - i === 2) d += `Q${rest[i].x} ${rest[i].y} ${rest[i + 1].x} ${rest[i + 1].y}`;
  if (rest.length - i === 1) d += `L${rest[i].x} ${rest[i].y}`;
  return d;
}

/** A point halfway along, for the label. */
export function middle(points: Point[], curved: boolean): Point {
  if (curved && points.length >= 4) {
    const segments = Math.floor((points.length - 1) / 3);
    const k = Math.floor(segments / 2) * 3;
    if (segments % 2 === 0) return points[k];
    const [a, b, c, d] = points.slice(k, k + 4);
    return { x: (a.x + 3 * b.x + 3 * c.x + d.x) / 8, y: (a.y + 3 * b.y + 3 * c.y + d.y) / 8 };
  }
  const a = points[Math.floor((points.length - 1) / 2)], b = points[Math.ceil((points.length - 1) / 2)];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
