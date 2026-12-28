import ELK, { type ELK as Elk } from "elkjs/lib/elk-api";
import { fromElk, toElk, type Layout, type LayoutOptions } from "./layout-graph";
import type { DiagramEdge, DiagramNode } from "./model";

let elk: Elk | undefined;
const cache = new Map<string, Promise<Layout>>();

/** Lays out in a web worker, so the page stays responsive with hundreds of tables. */
export function layout(key: string, nodes: DiagramNode[], edges: DiagramEdge[], options: LayoutOptions): Promise<Layout> {
  const hit = cache.get(key);
  if (hit) return hit;
  elk ??= new ELK({ workerUrl: "/vendor/elk-worker.min.js" });
  const run = elk.layout(toElk(nodes, edges, options)).then((root) => fromElk(root, edges));
  cache.set(key, run);
  if (cache.size > 40) cache.delete(cache.keys().next().value!);
  run.catch(() => cache.delete(key));
  return run;
}
