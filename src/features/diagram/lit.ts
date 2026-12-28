import { createContext, useContext } from "react";
import { indexSnapshot } from "@/shared/derive";
import type { DatabaseSnapshot } from "@/shared/metadata";
import { useDiagram, type Picked } from "@/stores/diagram";

/** What the current pick or hover lights up. Everything else dims. */
export type Lit = { nodes: Set<string>; edges: Set<string> | "touching"; focus: string | null; columns: Map<string, Set<string>> };

export const SnapshotContext = createContext<DatabaseSnapshot | null>(null);
const cache = new WeakMap<DatabaseSnapshot, Map<string, Lit | null>>();

export function litFor(snapshot: DatabaseSnapshot | null, target: Picked): Lit | null {
  if (!snapshot || !target) return null;
  const perSnapshot = cache.get(snapshot) ?? cache.set(snapshot, new Map()).get(snapshot)!;
  const key = `${target.type}:${target.id}`;
  if (perSnapshot.has(key)) return perSnapshot.get(key)!;
  const index = indexSnapshot(snapshot);
  let lit: Lit | null = null;
  if (target.type === "table" && index.tables.has(target.id)) {
    const columns = new Map<string, Set<string>>();
    const add = (id: string, names: string[]) => { const set = columns.get(id) ?? new Set(); names.forEach((n) => set.add(n)); columns.set(id, set); };
    for (const r of [...(index.outgoing.get(target.id) ?? []), ...(index.incoming.get(target.id) ?? [])]) { add(r.source, r.sourceColumns); add(r.target, r.targetColumns); }
    lit = { nodes: new Set([target.id, ...index.neighbours.get(target.id)!]), edges: "touching", focus: target.id, columns };
  } else if (target.type === "relation") {
    const r = snapshot.relations.find((x) => x.id === target.id);
    if (r) {
      const columns = new Map([[r.source, new Set(r.sourceColumns)]]);
      columns.set(r.target, new Set([...(columns.get(r.target) ?? []), ...r.targetColumns]));
      lit = { nodes: new Set([r.source, r.target]), edges: new Set([r.id]), focus: null, columns };
    }
  } else if (target.type === "schema") {
    const id = `schema:${target.id}`;
    const nodes = new Set([id]);
    for (const { source, target: to } of [...snapshot.relations, ...snapshot.dependencies]) {
      const a = index.tables.get(source)?.schema, b = index.tables.get(to)?.schema;
      if (a === target.id && b) nodes.add(`schema:${b}`);
      if (b === target.id && a) nodes.add(`schema:${a}`);
    }
    lit = { nodes, edges: "touching", focus: id, columns: new Map() };
  }
  perSnapshot.set(key, lit);
  return lit;
}

const useTarget = <T,>(select: (lit: Lit | null) => T): T => {
  const snapshot = useContext(SnapshotContext);
  return useDiagram((s) => select(litFor(snapshot, s.hovered ?? s.picked)));
};

/** Each selector returns a primitive or a cached set, so only affected nodes re-render. */
export function useLit(id: string) {
  const dim = useTarget((lit) => lit !== null && !lit.nodes.has(id));
  const columns = useTarget((lit) => lit?.columns.get(id));
  const picked = useDiagram((s) => (s.picked?.type === "table" && s.picked.id === id) || (s.picked?.type === "schema" && `schema:${s.picked.id}` === id));
  return { dim, columns, picked };
}

export function useEdgeLit(id: string, source: string, target: string): "on" | "off" | "idle" {
  return useTarget((lit) => {
    if (!lit) return "idle";
    const on = lit.edges === "touching" ? lit.focus === source || lit.focus === target : lit.edges.has(id);
    return on ? "on" : "off";
  });
}
