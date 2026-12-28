import ELK, { type ELK as Elk } from "elkjs/lib/elk-api";
import type { Draft, DraftTable } from "@/shared/design";

let elk: Elk | undefined;

export async function arrange(draft: Draft, heightOf: (t: DraftTable) => number, width: number): Promise<Record<string, { x: number; y: number }>> {
  elk ??= new ELK({ workerUrl: "/vendor/elk-worker.min.js" });
  const result = await elk.layout({
    id: "root",
    layoutOptions: { "elk.algorithm": "layered", "elk.direction": "RIGHT", "elk.spacing.nodeNode": "36", "elk.layered.spacing.nodeNodeBetweenLayers": "110", "elk.spacing.componentComponent": "48", "elk.aspectRatio": "1.6" },
    children: draft.tables.map((t) => ({ id: t.id, width, height: heightOf(t) })),
    edges: draft.relations.filter((r) => r.source !== r.target).map((r) => ({ id: r.id, sources: [r.target], targets: [r.source] })),
  });
  return Object.fromEntries((result.children ?? []).map((c) => [c.id, { x: Math.round(c.x ?? 0), y: Math.round(c.y ?? 0) }]));
}
