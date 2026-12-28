import { indexSnapshot, schemaColor } from "@/shared/derive";
import { isView, type DatabaseSnapshot, type TableMeta } from "@/shared/metadata";

export const CELL_X = 2.1, CELL_Z = 1.7;
export const BLOCK_X = 1.3, BLOCK_Z = 0.95;
export const SLAB = 0.16;
type Vec = [number, number, number];
export type Block = { id: string; table: TableMeta; layer: number; x: number; z: number; height: number };
export type Layer = { schema: string; color: string; y: number; tables: number };
export type Root = { id: string; source: string; target: string; relationId: string | null; points: Vec[] };
export type StrataLayout = { layers: Layer[]; blocks: Block[]; roots: Root[]; width: number; depth: number; height: number };

type Link = { id: string; source: string; target: string; relationId: string | null };

/** Bottom to top: schemas that others refer to come first, so links mostly point down. */
export function layerOrder(schemas: string[], links: { from: string; to: string }[]): string[] {
  const left = new Set(schemas), order: string[] = [];
  while (left.size) {
    const score = new Map([...left].map((s) => [s, 0]));
    for (const { from, to } of links) if (from !== to && left.has(from) && left.has(to)) { score.set(to, score.get(to)! + 1); score.set(from, score.get(from)! - 1); }
    const next = [...left].reduce((a, b) => (score.get(b)! > score.get(a)! ? b : a));
    order.push(next);
    left.delete(next);
  }
  return order;
}

export function buildStrata(snapshot: DatabaseSnapshot, visible: Set<string>): StrataLayout {
  const { schemaOrder } = indexSnapshot(snapshot);
  const tables = snapshot.tables.filter((t) => visible.has(t.id));
  const schemaOf = new Map(tables.map((t) => [t.id, t.schema]));
  const links: Link[] = [
    ...snapshot.relations.map((r) => ({ id: r.id, source: r.source, target: r.target, relationId: r.id })),
    ...snapshot.dependencies.map((d) => ({ id: `reads:${d.source}>${d.target}`, source: d.source, target: d.target, relationId: null })),
  ].filter((l) => l.source !== l.target && schemaOf.has(l.source) && schemaOf.has(l.target));

  const groups = Map.groupBy(tables, (t) => t.schema);
  const order = layerOrder([...groups.keys()], links.map((l) => ({ from: schemaOf.get(l.source)!, to: schemaOf.get(l.target)! })));
  const most = Math.max(1, ...[...groups.values()].map((g) => g.length));
  const cols = Math.max(2, Math.ceil(Math.sqrt(most * 2.6))), rows = Math.max(1, Math.ceil(most / cols));
  const width = cols * CELL_X + 0.7, depth = rows * CELL_Z + 0.7;
  const gap = Math.max(2.3, Math.min(width * 0.36, (width * 1.35) / order.length));
  const cells = Array.from({ length: cols * rows }, (_, i) => ({ x: ((i % cols) - (cols - 1) / 2) * CELL_X, z: (Math.floor(i / cols) - (rows - 1) / 2) * CELL_Z }));
  const inward = cells.map((_, i) => i).sort((a, b) => Math.hypot(cells[a].x, cells[a].z) - Math.hypot(cells[b].x, cells[b].z));

  const near = new Map<string, string[]>(tables.map((t) => [t.id, []]));
  for (const l of links) { near.get(l.source)!.push(l.target); near.get(l.target)!.push(l.source); }
  const at = new Map<string, number>();
  const grids = order.map((schema) => {
    const grid: (string | null)[] = cells.map(() => null);
    [...groups.get(schema)!].sort((a, b) => near.get(b.id)!.length - near.get(a.id)!.length).forEach((t, i) => { grid[inward[i]] = t.id; at.set(t.id, inward[i]); });
    return grid;
  });
  // Swap tables within a layer while that shortens the links between them.
  const pull = (id: string, cell: number) => {
    let cost = 0.12 * Math.hypot(cells[cell].x, cells[cell].z);
    for (const other of near.get(id)!) cost += Math.hypot(cells[cell].x - cells[at.get(other)!].x, cells[cell].z - cells[at.get(other)!].z);
    return cost;
  };
  const passes = Math.max(1, Math.min(10, Math.floor(1_500_000 / (tables.length * cells.length || 1))));
  for (let pass = 0, moved = true; pass < passes && moved; pass++) {
    moved = false;
    for (const grid of grids) for (let a = 0; a < grid.length; a++) for (let b = a + 1; b < grid.length; b++) {
      const p = grid[a], q = grid[b];
      if (!p && !q) continue;
      const cost = () => (p ? pull(p, at.get(p)!) : 0) + (q ? pull(q, at.get(q)!) : 0);
      const before = cost();
      if (p) at.set(p, b);
      if (q) at.set(q, a);
      if (cost() < before - 1e-6) { grid[a] = q; grid[b] = p; moved = true; }
      else { if (p) at.set(p, a); if (q) at.set(q, b); }
    }
  }

  const top = Math.log10(Math.max(10, ...tables.map((t) => t.rowEstimate ?? 0)) + 1);
  const heightOf = (t: TableMeta) => (isView(t.kind) && t.kind !== "matview" ? 0.12 : 0.22 + 1.05 * (Math.log10((t.rowEstimate ?? 0) + 1) / top));
  const layers = order.map((schema, i) => ({ schema, color: schemaColor(schemaOrder, schema), y: i * gap, tables: groups.get(schema)!.length }));
  const blocks = order.flatMap((schema, layer) => groups.get(schema)!.map((table) => ({ id: table.id, table, layer, ...cells[at.get(table.id)!], height: heightOf(table) })));
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const roots = links.map((l): Root => ({ id: l.id, source: l.source, target: l.target, relationId: l.relationId, points: curve(byId.get(l.source)!, byId.get(l.target)!, layers) }));
  return { layers, blocks, roots, width, depth, height: (order.length - 1) * gap };
}

/** Between layers a link drops like a root. Within a layer it arcs over the blocks. */
function curve(a: Block, b: Block, layers: Layer[]): Vec[] {
  const ya = layers[a.layer].y, yb = layers[b.layer].y;
  const out: Vec[] = [];
  const bezier = (p: Vec, c: Vec, d: Vec, q: Vec, n: number) => {
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      out.push([0, 1, 2].map((k) => u * u * u * p[k] + 3 * u * u * t * c[k] + 3 * u * t * t * d[k] + t * t * t * q[k]) as Vec);
    }
  };
  if (a.layer === b.layer) {
    const rise = Math.max(a.height, b.height) + 0.35 + Math.hypot(a.x - b.x, a.z - b.z) * 0.16;
    bezier([a.x, ya + a.height, a.z], [a.x, ya + rise, a.z], [b.x, yb + rise, b.z], [b.x, yb + b.height, b.z], 18);
  } else {
    const [up, down, yu, yd] = ya > yb ? [a, b, ya, yb] : [b, a, yb, ya];
    const from = yu - SLAB, to = yd + down.height, bend = (from - to) * 0.5;
    bezier([up.x, from, up.z], [up.x, from - bend, up.z], [down.x, to + bend, down.z], [down.x, to, down.z], 22);
  }
  return out;
}
