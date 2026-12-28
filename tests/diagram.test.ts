import ELK from "elkjs/lib/elk.bundled.js";
import { describe, expect, it } from "vitest";
import { clusters, fromElk, toElk, type LayoutOptions } from "@/features/diagram/layout-graph";
import { buildDependencies, buildRelations, buildTables, neighbourhood, rowOffset, type DiagramNode } from "@/features/diagram/model";
import { buildStrata, layerOrder } from "@/features/diagram/strata-layout";
import type { ColumnMeta, DatabaseSnapshot, RelationMeta, TableMeta } from "@/shared/metadata";

/** A made-up database: `n` tables in `schemas` schemas, each referencing up to two earlier ones. */
function fake(n: number, schemas: number, isolated = 0): DatabaseSnapshot {
  const column = (name: string, position: number, type = "integer"): ColumnMeta => ({ name, position, type, family: "number", nullable: false, default: null, generated: null, identity: false, enumValues: null, comment: null });
  const relations: RelationMeta[] = [];
  const tables = Array.from({ length: n }, (_, i): TableMeta => {
    const schema = `s${i % schemas}`, name = `table_${i}`, id = `${schema}.${name}`;
    const parents = i < 2 || i >= n - isolated ? [] : [...new Set([Math.floor(i / 3), Math.floor(i / 2)])];
    for (const p of parents) relations.push({ id: `fk_${i}_${p}`, name: `fk_${i}_${p}`, source: id, sourceColumns: [`t${p}_id`], target: `s${p % schemas}.table_${p}`, targetColumns: ["id"], cardinality: "one-to-many", optional: false, onUpdate: "NO ACTION", onDelete: "NO ACTION", indexed: true });
    return { id, schema, name, kind: "table", comment: null, rowEstimate: 10, sizeBytes: 100, indexBytes: 0, partitions: 0, junction: false, indexes: [], constraints: [], primaryKey: ["id"],
      columns: [column("id", 1), ...parents.map((p, k) => column(`t${p}_id`, k + 2)), column("name", 8, "text"), column("created_at", 9, "timestamp")] };
  });
  return { engine: "postgres", version: "16", database: "fake", user: "u", sizeBytes: 0, isReplica: false, capturedAt: "", schemas: Array.from({ length: schemas }, (_, i) => ({ name: `s${i}`, comment: null })), tables, relations, dependencies: [], siblings: [] };
}

async function arrange(snapshot: DatabaseSnapshot, options: LayoutOptions, mode: "all" | "keys" | "names" = "all") {
  const ids = new Set(snapshot.tables.map((t) => t.id));
  const nodes = buildTables(snapshot, ids, mode, new Set());
  const edges = buildRelations(snapshot, ids, nodes);
  const started = performance.now();
  const { positions, routes } = fromElk(await new ELK().layout(toElk(nodes, edges, options)), edges);
  return { nodes: nodes.map((n) => ({ ...n, position: positions[n.id] })), edges, routes, ms: performance.now() - started };
}

const overlaps = (nodes: DiagramNode[]) => nodes.flatMap((a, i) => nodes.slice(i + 1).filter((b) =>
  a.position.x < b.position.x + b.width! && b.position.x < a.position.x + a.width! && a.position.y < b.position.y + b.height! && b.position.y < a.position.y + a.height!));

describe("diagram layout", () => {
  it("places every table once, without overlaps", async () => {
    const { nodes } = await arrange(fake(40, 4, 6), { direction: "RIGHT", group: true, spacing: 32 });
    expect(nodes.every((n) => n.position)).toBe(true);
    expect(overlaps(nodes)).toHaveLength(0);
  });

  it("starts and ends each line at its own column's row", async () => {
    const { nodes, edges, routes } = await arrange(fake(24, 3), { direction: "RIGHT", group: true, spacing: 32 });
    const at = new Map(nodes.map((n) => [n.id, n]));
    for (const e of edges) {
      if (e.type !== "relation") continue;
      const source = at.get(e.source)!, target = at.get(e.target)!, { points } = routes[e.id];
      expect(points[0].x).toBeCloseTo(source.position.x, 0);
      expect(points[0].y).toBeCloseTo(source.position.y + rowOffset(source, e.data!.relation.sourceColumns[0]), 0);
      expect(points.at(-1)!.x).toBeCloseTo(target.position.x + target.width!, 0);
      expect(points.at(-1)!.y).toBeCloseTo(target.position.y + rowOffset(target, "id"), 0);
    }
  });

  it("routes lines around tables, never through them", async () => {
    const { nodes, routes } = await arrange(fake(30, 3), { direction: "RIGHT", group: true, spacing: 32 });
    for (const { points } of Object.values(routes)) {
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1], points[i]];
        const hit = nodes.find((n) => Math.min(a.x, b.x) < n.position.x + n.width! - 1 && Math.max(a.x, b.x) > n.position.x + 1 && Math.min(a.y, b.y) < n.position.y + n.height! - 1 && Math.max(a.y, b.y) > n.position.y + 1);
        expect(hit?.id).toBeUndefined();
      }
    }
  });

  it.each([["one schema", 1, false], ["grouped schemas", 8, true]])("keeps 320 tables legible when everything fits: %s", async (_, schemas, group) => {
    const { nodes, ms } = await arrange(fake(320, schemas, 32), { direction: "RIGHT", group, spacing: 32 }, "names");
    expect(nodes.every((n) => n.position)).toBe(true);
    expect(overlaps(nodes)).toHaveLength(0);
    const width = Math.max(...nodes.map((n) => n.position.x + n.width!)) - Math.min(...nodes.map((n) => n.position.x));
    const height = Math.max(...nodes.map((n) => n.position.y + n.height!)) - Math.min(...nodes.map((n) => n.position.y));
    expect(Math.min(1150 / width, 740 / height)).toBeGreaterThan(0.2);
    expect(ms).toBeLessThan(6_000);
  }, 30_000);

  it("clusters linked tables without letting a hub swallow everything", () => {
    const ids = Array.from({ length: 80 }, (_, i) => `t${i}`);
    const links = ids.slice(1).map((id, i) => ({ source: id, target: i % 2 ? "t0" : `t${Math.max(1, i - 1)}` }));
    const found = clusters(ids, links);
    expect(found.flat().sort()).toEqual([...ids].sort());
    expect(Math.max(...found.map((c) => c.length))).toBeLessThanOrEqual(26);
  });
});

describe("diagram model", () => {
  const snapshot = fake(20, 2);
  it("finds neighbours step by step", () => {
    const one = neighbourhood(snapshot, "s0.table_0", 1), two = neighbourhood(snapshot, "s0.table_0", 2);
    expect(one.has("s0.table_0")).toBe(true);
    expect(two.size).toBeGreaterThan(one.size);
  });
  it("leaves out lines to hidden tables", () => {
    const ids = new Set(["s0.table_0", "s1.table_1"]);
    expect(buildDependencies(snapshot, ids)).toHaveLength(0);
  });
  it("keeps key columns when a wide table is shortened", () => {
    const wide = structuredClone(fake(4, 1));
    const last = wide.tables[3];
    last.columns = [...Array.from({ length: 30 }, (_, i) => ({ ...last.columns[1], name: `c${i}`, position: i + 1 })), last.columns.find((c) => c.name === "t1_id")!];
    const [node] = buildTables(wide, new Set([last.id]), "all", new Set());
    if (node.type !== "table") throw new Error("expected a table");
    expect(node.data.columns).toHaveLength(14);
    expect(node.data.hiddenCount).toBe(17);
    expect(node.data.columns.some((c) => c.name === "t1_id")).toBe(true);
  });
});

describe("3D layers", () => {
  it("puts the schemas others build on underneath", () => {
    expect(layerOrder(["sales", "identity", "audit"], [{ from: "sales", to: "identity" }, { from: "audit", to: "sales" }, { from: "audit", to: "identity" }])).toEqual(["identity", "sales", "audit"]);
  });
  it("gives every table its own cell and every link a path, quickly", () => {
    const snapshot = fake(600, 8, 40);
    const started = performance.now();
    const { blocks, roots, layers } = buildStrata(snapshot, new Set(snapshot.tables.map((t) => t.id)));
    expect(performance.now() - started).toBeLessThan(1500);
    expect(blocks).toHaveLength(600);
    expect(new Set(blocks.map((b) => `${b.layer}:${b.x}:${b.z}`)).size).toBe(600);
    expect(layers).toHaveLength(8);
    expect(roots.every((r) => r.points.flat().every(Number.isFinite))).toBe(true);
  });
  it("leaves hidden tables and their links out", () => {
    const snapshot = fake(12, 2);
    const { blocks, roots } = buildStrata(snapshot, new Set(["s0.table_0", "s0.table_2"]));
    expect(blocks.map((b) => b.id).sort()).toEqual(["s0.table_0", "s0.table_2"]);
    expect(roots.every((r) => ["s0.table_0", "s0.table_2"].includes(r.source))).toBe(true);
  });
});
