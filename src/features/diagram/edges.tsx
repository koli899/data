"use client";
import { EdgeLabelRenderer, getBezierPath, getSmoothStepPath, Position, useInternalNode, type EdgeProps, type InternalNode } from "@xyflow/react";
import { memo } from "react";
import { cn } from "@/lib/utils";
import { useEdgeLit } from "./lit";
import { middle, roundedPath, splinePath, type Point, type Route } from "./layout-graph";
import type { DiagramEdge } from "./model";

type Of<T extends DiagramEdge["type"]> = EdgeProps<Extract<DiagramEdge, { type?: T }>>;
type Box = { x: number; y: number; w: number; h: number };

export const box = (n: InternalNode): Box => ({ ...n.internals.positionAbsolute, w: n.width ?? n.measured.width ?? 0, h: n.height ?? n.measured.height ?? 0 });

/** Leaves from whichever sides face each other, and re-decides while you drag. */
function sides(a: Box, b: Box) {
  if (b.x > a.x + a.w + 28) return { sx: a.x + a.w, sd: 1, tx: b.x, td: -1 };
  if (b.x + b.w < a.x - 28) return { sx: a.x, sd: -1, tx: b.x + b.w, td: 1 };
  return { sx: a.x + a.w, sd: 1, tx: b.x + b.w, td: 1 };
}

/** The computed route holds until one of its tables is moved by hand. */
const settled = (route: Route | undefined, from: Box, to: Box): route is Route =>
  Boolean(route && route.from.x === from.x && route.from.y === from.y && route.to.x === to.x && route.to.y === to.y);

/** Crow's foot ends: a fork is "many", a bar is "one", a circle is "may be none". */
export function End({ x, y, d, many, optional, color }: { x: number; y: number; d: number; many: boolean; optional: boolean; color: string }) {
  const far = many ? 15 : 11;
  return (
    <g stroke={color} strokeWidth="1.4" fill="none" strokeLinecap="round">
      {many ? <path d={`M${x} ${y - 5} L${x + 10 * d} ${y} L${x} ${y + 5}`} /> : <path d={`M${x + 6 * d} ${y - 5} V${y + 5}`} />}
      {optional ? <circle cx={x + far * d} cy={y} r="3" fill="var(--panel)" /> : <path d={`M${x + far * d - (many ? 2 * d : 0)} ${y - 5} V${y + 5}`} />}
    </g>
  );
}

export type { Box };
/** From one row to another, along the routed path when there is one. */
export function relationPath(from: Box, to: Box, sourceY: number, targetY: number, lane: number, auto?: Point[], loose = false) {
  const { sx, sd, tx, td } = auto ? { sx: from.x, sd: -1, tx: to.x + to.w, td: 1 } : sides(from, to);
  const sy = from.y + sourceY, ty = to.y + targetY;
  const between = Math.abs(tx - sx);
  const facing = sd !== td;
  const ends = { sourceX: sx, sourceY: sy, sourcePosition: sd === 1 ? Position.Right : Position.Left, targetX: tx, targetY: ty, targetPosition: td === 1 ? Position.Right : Position.Left };
  const path = auto ? roundedPath(auto) : loose ? getBezierPath({ ...ends, curvature: 0.35 })[0] : getSmoothStepPath({
    ...ends,
    borderRadius: 10, offset: facing ? 24 : 26 + lane * 7,
    // Spread parallel edges across the gap between two layers.
    centerX: facing ? (sx + tx) / 2 + (lane - 2.5) * Math.min(9, between / 16) : undefined,
  })[0];
  return { path, sx, sy, sd, tx, ty, td };
}

export const RelationEdge = memo(function RelationEdge({ id, source, target, data, interactionWidth }: Of<"relation">) {
  const a = useInternalNode(source), b = useInternalNode(target);
  const lit = useEdgeLit(id, source, target);
  if (!a || !b || !data) return null;
  const from = box(a), to = box(b);
  const auto = settled(data.route, from, to) ? data.route.points : undefined;
  const { path, sx, sy, sd, tx, ty, td } = relationPath(from, to, data.sourceY, data.targetY, data.lane, auto, !data.route);
  const color = lit === "on" ? "var(--verdigris)" : "var(--ink-3)";
  const { relation } = data;
  return (
    <g className={cn("transition-opacity duration-200", lit === "off" ? "opacity-[0.07]" : lit === "on" ? "opacity-100" : data.route ? "opacity-60" : "opacity-[0.22]")}>
      <path d={path} fill="none" stroke={color} strokeWidth={lit === "on" ? 1.8 : 1.2} />
      {lit === "on" && <path d={path} fill="none" stroke="var(--raised)" strokeWidth="1.8" strokeDasharray="3 17" className="animate-[edge-flow_1.1s_linear_infinite] motion-reduce:hidden" />}
      <End x={sx} y={sy} d={sd} many={relation.cardinality !== "one-to-one"} optional color={color} />
      <End x={tx} y={ty} d={td} many={relation.cardinality === "many-to-many"} optional={relation.optional} color={color} />
      <path d={path} fill="none" stroke="transparent" strokeWidth={interactionWidth ?? 14} className="react-flow__edge-interaction" />
    </g>
  );
});

/** Without a route: a gentle curve between whichever sides face each other. */
function freehand(a: Box, b: Box): { path: string; label: Point } {
  const apart = b.x > a.x + a.w + 12 || b.x + b.w < a.x - 12;
  const { sx, sd, tx, td } = apart ? sides(a, b) : { sx: a.x + a.w / 2, sd: 0, tx: b.x + b.w / 2, td: 0 };
  const below = b.y > a.y;
  const [path, x, y] = getBezierPath({
    sourceX: sx, sourceY: apart ? a.y + a.h / 2 : below ? a.y + a.h : a.y, sourcePosition: apart ? (sd > 0 ? Position.Right : Position.Left) : below ? Position.Bottom : Position.Top,
    targetX: tx, targetY: apart ? b.y + b.h / 2 : below ? b.y : b.y + b.h, targetPosition: apart ? (td > 0 ? Position.Right : Position.Left) : below ? Position.Top : Position.Bottom,
    curvature: 0.3,
  });
  return { path, label: { x, y } };
}

export const LinkEdge = memo(function LinkEdge({ id, source, target, data, interactionWidth }: Of<"link">) {
  const a = useInternalNode(source), b = useInternalNode(target);
  const lit = useEdgeLit(id, source, target);
  if (!a || !b || !data) return null;
  const from = box(a), to = box(b);
  const auto = settled(data.route, from, to) ? data.route : null;
  const { path, label } = auto ? { path: (auto.curved ? splinePath : roundedPath)(auto.points), label: middle(auto.points, auto.curved) } : freehand(from, to);
  const on = lit === "on";
  const weight = data.kind === "schemas" ? Math.min(1.2 + data.count * 0.35, 5) : on ? 1.8 : 1.2;
  return (
    <>
      <g className={cn("transition-opacity duration-200", lit === "off" ? "opacity-[0.07]" : on ? "opacity-100" : data.route ? "opacity-60" : "opacity-[0.22]")}>
        <path d={path} fill="none" stroke={on ? "var(--verdigris)" : "var(--ink-3)"} strokeWidth={weight} strokeDasharray={data.kind === "reads" ? "5 4" : undefined} markerEnd={`url(#diagram-arrow${on ? "-on" : ""})`} />
        <path d={path} fill="none" stroke="transparent" strokeWidth={interactionWidth ?? 14} className="react-flow__edge-interaction" />
      </g>
      {data.kind === "schemas" && (
        <EdgeLabelRenderer>
          <span className={cn("tnum absolute rounded-full bg-raised px-2 py-0.5 text-xs text-ink-2 shadow-[0_0_0_1px_var(--line-strong)] transition-opacity", lit === "off" && "opacity-20")} style={{ transform: `translate(-50%,-50%) translate(${label.x}px,${label.y}px)` }}>
            {data.count}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

export const EdgeDefs = () => (
  <svg className="absolute size-0" aria-hidden>
    <defs>
      {[["", "var(--ink-3)"], ["-on", "var(--verdigris)"]].map(([suffix, fill]) => (
        <marker key={suffix} id={`diagram-arrow${suffix}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M1 1.5 L9 5 L1 8.5 Z" fill={fill} /></marker>
      ))}
    </defs>
  </svg>
);
