import type { Edge, Node } from "@xyflow/react";
import { indexSnapshot, schemaColor } from "@/shared/derive";
import { plural, shortType } from "@/shared/format";
import type { ColumnMeta, DatabaseSnapshot, RelationMeta, TableMeta } from "@/shared/metadata";
import { capital, termsFor } from "@/shared/terms";
import type { ColumnMode } from "@/stores/diagram";
import type { Route } from "./layout-graph";

export const HEAD = 34;
export const ROW = 24;
export const FOOT = 24;
const MAX_ROWS = 14;

export type TableNodeData = {
  table: TableMeta;
  color: string;
  columns: ColumnMeta[];
  hiddenCount: number;
  foreign: Set<string>;
  compact: boolean;
};
export type SchemaNodeData = { name: string; color: string; tables: number; views: number; bytes: number; largest: string[] };
export type RegionNodeData = { name: string; color: string };
export type DiagramNode = Node<TableNodeData, "table"> | Node<SchemaNodeData, "schema"> | Node<RegionNodeData, "region">;

export type RelationEdgeData = { relation: RelationMeta; sourceY: number; targetY: number; lane: number; route?: Route };
export type LinkEdgeData = { kind: "foreign" | "reads" | "schemas"; count: number; relationId?: string; route?: Route };
export type DiagramEdge = Edge<RelationEdgeData, "relation"> | Edge<LinkEdgeData, "link">;

/** Vertical centre of a column's row, or of the header when the column isn't shown. */
export function rowOffset(node: DiagramNode, column: string): number {
  if (node.type !== "table") return (node.height ?? 0) / 2;
  const i = node.data.columns.findIndex((c) => c.name === column);
  return i < 0 ? Math.min(HEAD, node.height ?? HEAD) / 2 : HEAD + 3 + i * ROW + ROW / 2;
}

/** Keys always survive trimming: they are what the diagram is about. */
function pickColumns(table: TableMeta, mode: ColumnMode, foreign: Set<string>, referenced: Set<string>, expanded: boolean) {
  if (mode === "names") return { columns: [], hiddenCount: 0 };
  const key = (c: ColumnMeta) => table.primaryKey.includes(c.name) || foreign.has(c.name) || referenced.has(c.name);
  if (mode === "keys") return { columns: table.columns.filter(key), hiddenCount: 0 };
  // Fields inside another one wait behind the button, unless a line starts or ends there.
  const plain = table.columns.filter((c) => !c.nested || key(c));
  if (expanded || (table.columns.length <= MAX_ROWS && plain.length === table.columns.length)) return { columns: table.columns, hiddenCount: 0 };
  const keep = new Set(table.columns.filter(key).map((c) => c.name));
  for (const c of plain) if (keep.size < MAX_ROWS) keep.add(c.name);
  const columns = table.columns.filter((c) => keep.has(c.name));
  return { columns, hiddenCount: table.columns.length - columns.length };
}

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

export function buildTables(snapshot: DatabaseSnapshot, ids: Set<string>, mode: ColumnMode, expanded: Set<string>, compact = false) {
  const { tables, foreignKeys, incoming, schemaOrder } = indexSnapshot(snapshot);
  const words = termsFor(snapshot.engine);
  const nodes: DiagramNode[] = [];
  for (const id of ids) {
    const table = tables.get(id);
    if (!table) continue;
    const foreign = new Set(foreignKeys.get(id)?.keys());
    const referenced = new Set((incoming.get(id) ?? []).flatMap((r) => r.targetColumns));
    const { columns, hiddenCount } = compact ? { columns: [], hiddenCount: 0 } : pickColumns(table, mode, foreign, referenced, expanded.has(id));
    const widest = Math.max(0, ...columns.map((c) => c.name.length * 6.9 + Math.min(shortType(c.type).length + 1, 21) * 6.7 + 52 + (foreign.has(c.name) && table.primaryKey.includes(c.name) ? 14 : 0)));
    const width = Math.round(clamp(Math.max(table.name.length * 7.8 + 72, widest), 176, 320));
    const height = HEAD + (columns.length ? columns.length * ROW + 7 : 0) + (hiddenCount ? FOOT : 0);
    nodes.push({
      id, type: "table", position: { x: 0, y: 0 }, width, height,
      ariaLabel: `${table.id}, ${plural(table.columns.length, words.column)}`,
      data: { table, color: schemaColor(schemaOrder, table.schema), columns, hiddenCount, foreign, compact },
    });
  }
  return nodes;
}

export function buildRelations(snapshot: DatabaseSnapshot, ids: Set<string>, nodes: DiagramNode[]): DiagramEdge[] {
  const boxes = new Map(nodes.map((n) => [n.id, n]));
  const lanes = new Map<string, number>();
  return snapshot.relations.flatMap((relation): DiagramEdge[] => {
    if (!ids.has(relation.source) || !ids.has(relation.target)) return [];
    // Edges entering the same table fan out slightly so they don't overlap.
    const lane = lanes.get(relation.target) ?? 0;
    lanes.set(relation.target, lane + 1);
    return [{
      id: relation.id, type: "relation", source: relation.source, target: relation.target, interactionWidth: 14,
      ariaLabel: `${relation.source} references ${relation.target}`,
      data: { relation, sourceY: rowOffset(boxes.get(relation.source)!, relation.sourceColumns[0]), targetY: rowOffset(boxes.get(relation.target)!, relation.targetColumns[0]), lane: lane % 6 },
    }];
  });
}

export function buildDependencies(snapshot: DatabaseSnapshot, ids: Set<string>): DiagramEdge[] {
  const pairs = new Map<string, DiagramEdge>();
  const add = (source: string, target: string, kind: LinkEdgeData["kind"], relationId?: string) => {
    if (source === target || !ids.has(source) || !ids.has(target)) return;
    const id = `${kind}:${source}>${target}`;
    const hit = pairs.get(id);
    if (hit) (hit.data as LinkEdgeData).count++;
    else pairs.set(id, { id, type: "link", source, target, interactionWidth: 14, data: { kind, count: 1, relationId } });
  };
  for (const r of snapshot.relations) add(r.source, r.target, "foreign", r.id);
  for (const d of snapshot.dependencies) add(d.source, d.target, "reads");
  return [...pairs.values()];
}

export function buildSchemaMap(snapshot: DatabaseSnapshot): { nodes: DiagramNode[]; edges: DiagramEdge[] } {
  const { tables, schemaOrder } = indexSnapshot(snapshot);
  const words = termsFor(snapshot.engine);
  const bySchema = Map.groupBy(snapshot.tables, (t) => t.schema);
  const nodes = snapshot.schemas.map(({ name }): DiagramNode => {
    const list = bySchema.get(name) ?? [];
    const views = list.filter((t) => t.kind === "view" || t.kind === "matview").length;
    const largest = [...list].sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0)).slice(0, 4).map((t) => t.name);
    return {
      id: `schema:${name}`, type: "schema", position: { x: 0, y: 0 }, width: 236, height: 64 + largest.length * 20 + (list.length > 4 ? 20 : 0) + 8,
      ariaLabel: `${capital(words.schema)} ${name}, ${list.length} ${words.tables} and views`,
      data: { name, color: schemaColor(schemaOrder, name), tables: list.length - views, views, bytes: list.reduce((n, t) => n + (t.sizeBytes ?? 0), 0), largest },
    };
  });
  const counts = new Map<string, number>();
  for (const { source, target } of [...snapshot.relations, ...snapshot.dependencies]) {
    const a = tables.get(source)?.schema, b = tables.get(target)?.schema;
    if (a && b && a !== b) counts.set(`${a}\u0000${b}`, (counts.get(`${a}\u0000${b}`) ?? 0) + 1);
  }
  const edges = [...counts].map(([key, count]): DiagramEdge => {
    const [a, b] = key.split("\u0000");
    return { id: `schemas:${key}`, type: "link", source: `schema:${a}`, target: `schema:${b}`, data: { kind: "schemas", count } };
  });
  return { nodes, edges };
}

/** Everything within `depth` steps of a table. */
export function neighbourhood(snapshot: DatabaseSnapshot, center: string, depth: number): Set<string> {
  const { neighbours } = indexSnapshot(snapshot);
  const seen = new Set([center]);
  let edge = [center];
  for (let i = 0; i < depth; i++) {
    edge = edge.flatMap((id) => [...(neighbours.get(id) ?? [])]).filter((id) => !seen.has(id) && seen.add(id));
  }
  return seen;
}

const PAD = 16;

/** Schema backdrops follow their tables, so dragging a table reshapes its region. */
export function regionsFor(nodes: DiagramNode[]): DiagramNode[] {
  const groups = new Map<string, { color: string; x0: number; y0: number; x1: number; y1: number }>();
  for (const n of nodes) {
    if (n.type !== "table") continue;
    const { x, y } = n.position;
    const x1 = x + (n.width ?? 0), y1 = y + (n.height ?? 0);
    const g = groups.get(n.data.table.schema);
    if (g) { g.x0 = Math.min(g.x0, x); g.y0 = Math.min(g.y0, y); g.x1 = Math.max(g.x1, x1); g.y1 = Math.max(g.y1, y1); }
    else groups.set(n.data.table.schema, { color: n.data.color, x0: x, y0: y, x1, y1 });
  }
  return [...groups].map(([name, g]) => ({
    id: `region:${name}`, type: "region", position: { x: g.x0 - PAD, y: g.y0 - PAD }, width: Math.round(g.x1 - g.x0 + PAD * 2), height: Math.round(g.y1 - g.y0 + PAD * 2),
    // Rebuilt whenever a table moves. Left unmeasured, each rebuild would trigger a measurement, and that another rebuild.
    measured: { width: Math.round(g.x1 - g.x0 + PAD * 2), height: Math.round(g.y1 - g.y0 + PAD * 2) },
    data: { name, color: g.color }, draggable: false, selectable: false, focusable: false, zIndex: -1, style: { pointerEvents: "none" },
  }));
}
