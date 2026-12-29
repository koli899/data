"use client";
import { CameraControls, Edges, Line } from "@react-three/drei";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Box, Maximize } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useResolvedTheme } from "@/components/theme";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/controls";
import { EmptyState } from "@/components/ui/feedback";
import { Tooltip } from "@/components/ui/tooltip";
import { token } from "@/features/charts/theme-colors";
import { useMedia } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { formatCompact, plural } from "@/shared/format";
import { isView, type DatabaseSnapshot } from "@/shared/metadata";
import { termsFor } from "@/shared/terms";
import { useDiagram } from "@/stores/diagram";
import type { CameraApi } from "./canvas";
import { litFor } from "./lit";
import { BLOCK_X, BLOCK_Z, buildStrata, SLAB, type StrataLayout } from "./strata-layout";

type Angle = "angle" | "side";
const ANGLES: Record<Angle, { azimuth: number; polar: number }> = {
  angle: { azimuth: 0.62, polar: 1.12 },
  side: { azimuth: 0, polar: Math.PI / 2 - 0.05 },
};
const FOV = 30;
const LABEL_LIMIT = 40;

function hasWebgl() {
  try { return Boolean(document.createElement("canvas").getContext("webgl2")); } catch { return false; }
}

/** The database as rock layers: each schema a slab, each table a block, each reference a root. */
export function Strata({ snapshot, visible, cameraRef, onFlat }: { snapshot: DatabaseSnapshot; visible: Set<string>; cameraRef: React.RefObject<CameraApi | null>; onFlat: () => void }) {
  const words = termsFor(snapshot.engine);
  const [supported] = useState(hasWebgl);
  const [angle, setAngle] = useState<Angle>("angle");
  const [turn, setTurn] = useState(0);
  const overlay = useRef<HTMLDivElement>(null);
  const layout = useMemo(() => buildStrata(snapshot, visible), [snapshot, visible]);
  const theme = useResolvedTheme();
  const colors = useMemo(() => {
    void theme; // The same tokens resolve differently per theme.
    return { raised: token("--raised"), canvas: token("--canvas"), ink: token("--ink"), line: token("--line-strong"), link: token("--ink-3"), verdigris: token("--verdigris"), layers: layout.layers.map((l) => token(l.color.slice(4, -1))), dark: theme === "dark" };
  }, [theme, layout]);

  if (!supported) return <EmptyState className="h-full" icon={<Box />} title="3D needs WebGL" action={<Button variant="primary" onClick={onFlat}>Open the flat diagram</Button>}>This browser has WebGL turned off or doesn’t support it. The flat diagram shows the same {words.tables} and relationships.</EmptyState>;
  if (!layout.blocks.length) return null;
  return (
    <div className="absolute inset-0" role="img" aria-label={`3D view of ${plural(layout.blocks.length, words.table)} in ${plural(layout.layers.length, words.schema)}. The other views show the same data as text.`}>
      <Canvas flat frameloop="demand" dpr={[1, 2]} camera={{ fov: FOV, near: 0.5, far: 2000 }} gl={{ antialias: true, alpha: true }} onPointerMissed={() => useDiagram.getState().pick(null)}>
        <ambientLight intensity={colors.dark ? 1.5 : 1.9} />
        <directionalLight position={[6, 14, 9]} intensity={colors.dark ? 1.7 : 1.6} />
        <directionalLight position={[-9, 4, -6]} intensity={0.45} />
        <Scene layout={layout} snapshot={snapshot} colors={colors} />
        <Rig layout={layout} angle={angle} turn={turn} cameraRef={cameraRef} />
        <PlaceLabels overlayRef={overlay} snapshot={snapshot} layout={layout} />
      </Canvas>
      <Labels ref={overlay} snapshot={snapshot} layout={layout} />
      <div className="pointer-events-none absolute inset-x-3 bottom-3 flex flex-wrap items-end justify-between gap-2">
        <p className="rounded-md bg-canvas/85 px-2 py-1 text-xs leading-relaxed text-ink-2 max-md:hidden">{layout.layers.length > 1 && <>Each layer is a {words.schema}. Lower layers are the ones others build on.<br /></>}Taller blocks hold more {words.rows}. Drag to turn, scroll to zoom.</p>
        <div className="pointer-events-auto flex items-center gap-1.5 rounded-lg bg-raised p-1 shadow-[0_0_0_1px_var(--line),var(--shadow-lift)]">
          <Segmented size="sm" aria-label="Camera" value={angle} onValueChange={(v) => { setAngle(v); setTurn((n) => n + 1); }} items={[{ value: "angle", label: "Angle" }, { value: "side", label: "Side" }]} />
          <Tooltip label="Back to the full view"><Button variant="ghost" size="icon-sm" aria-label="Back to the full view" onClick={() => setTurn((n) => n + 1)}><Maximize /></Button></Tooltip>
        </div>
      </div>
    </div>
  );
}

type Colors = { raised: string; canvas: string; ink: string; line: string; link: string; verdigris: string; layers: string[]; dark: boolean };
const mix = (a: string, b: string, t: number) => new THREE.Color(a).lerp(new THREE.Color(b), t);

function Scene({ layout, snapshot, colors }: { layout: StrataLayout; snapshot: DatabaseSnapshot; colors: Colors }) {
  const target = useDiagram((s) => s.hovered ?? s.picked);
  const lit = litFor(snapshot, target);
  const on = useMemo(() => (lit ? layout.roots.filter((r) => (lit.edges === "touching" ? r.source === lit.focus || r.target === lit.focus : lit.edges.has(r.id))) : []), [layout, lit]);
  const bold = useMemo(() => on.flatMap((r) => r.points.slice(1).flatMap((p, i) => [r.points[i], p])), [on]);
  return (
    <>
      {layout.layers.map((l, i) => (
        <group key={l.schema} position={[0, l.y, 0]}>
          <mesh position={[0, -SLAB / 2, 0]} raycast={() => null} renderOrder={-1}>
            <boxGeometry args={[layout.width, SLAB, layout.depth]} />
            <meshStandardMaterial color={mix(colors.raised, colors.layers[i], colors.dark ? 0.2 : 0.14)} roughness={1} transparent opacity={0.78} depthWrite={false} />
            <Edges color={colors.layers[i]} lineWidth={1} transparent opacity={0.65} />
          </mesh>
        </group>
      ))}
      <Blocks layout={layout} colors={colors} lit={lit?.nodes ?? null} />
      <Roots layout={layout} color={colors.link} opacity={lit ? 0.12 : 0.5} />
      {bold.length > 0 && <Line key={bold.length} points={bold} segments color={colors.verdigris} lineWidth={2.2} depthTest={false} transparent renderOrder={5} raycast={() => null} />}
    </>
  );
}

/** Labels are plain HTML over the canvas. The most relevant come first, and win when two would collide. */
function Labels({ ref, snapshot, layout }: { ref: React.Ref<HTMLDivElement>; snapshot: DatabaseSnapshot; layout: StrataLayout }) {
  const hovered = useDiagram((s) => (s.hovered?.type === "table" ? s.hovered.id : null));
  const picked = useDiagram((s) => (s.picked?.type === "table" ? s.picked.id : null));
  const lit = litFor(snapshot, useDiagram((s) => s.hovered ?? s.picked));
  const blocks = useMemo(() => {
    const degree = new Map<string, number>();
    for (const r of layout.roots) for (const id of [r.source, r.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
    const rank = (id: string) => (id === hovered ? 1e6 : id === picked ? 1e5 : 0) + (degree.get(id) ?? 0);
    return layout.blocks.filter((b) => !lit || lit.nodes.has(b.id)).sort((a, b) => rank(b.id) - rank(a.id)).slice(0, LABEL_LIMIT);
  }, [layout, lit, hovered, picked]);
  return (
    <div ref={ref} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden *:absolute *:left-0 *:top-0 *:whitespace-nowrap *:opacity-0">
      {layout.layers.map((l, i) => <span key={`layer:${l.schema}`} data-x={-layout.width / 2} data-y={l.y} data-z={layout.depth / 2} data-side="left" data-layer={i} className="flex items-center gap-1.5 pr-3 text-xs font-semibold text-ink"><span className="size-2 rounded-[2px]" style={{ background: l.color }} />{l.schema}</span>)}
      {blocks.map((b) => {
        const strong = b.id === hovered || b.id === picked;
        const rows = isView(b.table.kind) ? "View" : b.table.rowEstimate === null ? null : `${formatCompact(b.table.rowEstimate)} rows`;
        return <span key={b.id} data-x={b.x} data-y={layout.layers[b.layer].y + b.height} data-z={b.z} className={cn("rounded-[4px] px-1.5 py-px text-2xs font-medium", strong ? "z-10 bg-ink text-canvas" : "bg-raised/90 text-ink shadow-[0_0_0_1px_var(--line)]")}>{b.table.name}{b.id === hovered && rows && <span className="ml-1.5 font-normal opacity-70">{rows}</span>}</span>;
      })}
    </div>
  );
}

const put = (el: HTMLElement, x: number, y: number, shown: boolean) => { el.style.transform = `translate(${x}px, ${y}px)`; el.style.opacity = shown ? "1" : "0"; };

function PlaceLabels({ overlayRef, snapshot, layout }: { overlayRef: React.RefObject<HTMLDivElement | null>; snapshot: DatabaseSnapshot; layout: StrataLayout }) {
  const invalidate = useThree((s) => s.invalidate);
  const target = useDiagram((s) => s.hovered ?? s.picked);
  const sizes = useRef(new WeakMap<Element, { text: string; w: number; h: number }>());
  // The set of labels follows the selection, so draw one more frame after it changes.
  useEffect(() => { const id = requestAnimationFrame(() => invalidate()); return () => cancelAnimationFrame(id); }, [target, layout, snapshot, invalidate]);
  useFrame(({ camera, size }) => {
    if (!overlayRef.current) return;
    const point = new THREE.Vector3(), taken: { l: number; t: number; r: number; b: number }[] = [];
    camera.updateMatrixWorld();
    for (const el of overlayRef.current.children as HTMLCollectionOf<HTMLElement>) {
      const text = el.textContent;
      let box = sizes.current.get(el);
      if (!box || box.text !== text) sizes.current.set(el, (box = { text, w: el.offsetWidth, h: el.offsetHeight }));
      point.set(Number(el.dataset.x), Number(el.dataset.y), Number(el.dataset.z)).project(camera);
      const x = ((point.x + 1) / 2) * size.width, y = ((1 - point.y) / 2) * size.height, left = el.dataset.side === "left";
      const l = Math.round(left ? Math.max(4, x - box.w) : x - box.w / 2), t = Math.round(left ? y - box.h / 2 : y - box.h - 4);
      const rect = { l: l - 2, t: t - 1, r: l + box.w + 2, b: t + box.h + 1 };
      const free = point.z < 1 && !taken.some((o) => rect.l < o.r && rect.r > o.l && rect.t < o.b && rect.b > o.t);
      if (free) taken.push(rect);
      put(el, l, t, free);
    }
  });
  return null;
}

function Blocks({ layout, colors, lit }: { layout: StrataLayout; colors: Colors; lit: Set<string> | null }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    const m = mesh.current!, matrix = new THREE.Matrix4();
    layout.blocks.forEach((b, i) => m.setMatrixAt(i, matrix.compose(new THREE.Vector3(b.x, layout.layers[b.layer].y + b.height / 2, b.z), new THREE.Quaternion(), new THREE.Vector3(BLOCK_X, b.height, BLOCK_Z))));
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    invalidate();
  }, [layout, invalidate]);
  useLayoutEffect(() => {
    const m = mesh.current!;
    layout.blocks.forEach((b, i) => {
      const base = isView(b.table.kind) ? mix(colors.raised, colors.layers[b.layer], 0.5) : new THREE.Color(colors.layers[b.layer]);
      m.setColorAt(i, lit && !lit.has(b.id) ? base.lerp(new THREE.Color(colors.canvas), 0.78) : base);
    });
    m.instanceColor!.needsUpdate = true;
    invalidate();
  }, [layout, colors, lit, invalidate]);
  const over = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const id = layout.blocks[e.instanceId!]?.id, now = useDiagram.getState().hovered;
    if (e.pointerType === "touch" || !id || (now?.type === "table" && now.id === id)) return;
    useDiagram.getState().hover({ type: "table", id });
    document.body.style.cursor = "pointer";
  };
  const out = () => { useDiagram.getState().hover(null); document.body.style.cursor = ""; };
  useEffect(() => out, []);
  return (
    <instancedMesh key={layout.blocks.length} ref={mesh} args={[undefined, undefined, layout.blocks.length]} onPointerMove={over} onPointerOut={out}
      onClick={(e) => { if (e.delta > 4) return; e.stopPropagation(); useDiagram.getState().pick({ type: "table", id: layout.blocks[e.instanceId!].id }); }}>
      <boxGeometry />
      <meshStandardMaterial roughness={0.85} />
    </instancedMesh>
  );
}

/** Every root in one buffer, so hundreds cost a single draw call. */
function Roots({ layout, color, opacity }: { layout: StrataLayout; color: string; opacity: number }) {
  const geometry = useMemo(() => {
    const points = layout.roots.flatMap((r) => r.points.slice(1).flatMap((p, i) => [...r.points[i], ...p]));
    return new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  }, [layout]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <lineSegments geometry={geometry} raycast={() => null}><lineBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} /></lineSegments>;
}

function Rig({ layout, angle, turn, cameraRef }: { layout: StrataLayout; angle: Angle; turn: number; cameraRef: React.RefObject<CameraApi | null> }) {
  const controls = useRef<React.ComponentRef<typeof CameraControls>>(null);
  const still = useReducedMotion() ?? false;
  const size = useThree((s) => s.size);
  const wide = useMedia("(min-width: 768px)");
  const panel = useDiagram((s) => s.picked !== null);
  const middle = layout.height / 2;
  const started = useRef(false);

  const place = useCallback((to: Angle, smooth: boolean) => {
    const { azimuth, polar } = ANGLES[to];
    // Far enough that the box around the layers fits both ways at this angle.
    const w = Math.abs(Math.cos(azimuth)) * layout.width + Math.abs(Math.sin(azimuth)) * layout.depth;
    const d = Math.abs(Math.sin(azimuth)) * layout.width + Math.abs(Math.cos(azimuth)) * layout.depth;
    const h = Math.sin(polar) * (layout.height + 2) + Math.cos(polar) * d;
    const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2)), aspect = size.width / size.height;
    // Schema names hang off the left edge, so the width needs extra room.
    const label = Math.min(0.3, 220 / size.width);
    const distance = Math.max(h / 2 / tan / 0.84, w / 2 / tan / aspect / (0.94 - label)) + d * 0.35;
    const p = new THREE.Vector3().setFromSphericalCoords(distance, polar, azimuth);
    void controls.current?.setLookAt(p.x, middle + p.y, p.z, 0, middle, 0, smooth);
  }, [layout, size.width, size.height, middle]);

  useEffect(() => {
    // Opens as a flat cross-section, then turns to show its depth.
    if (!started.current) { started.current = true; if (!still) place("side", false); place(angle, !still); }
    else place(angle, !still);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- resizing alone must not undo the reader's own view
  }, [layout, angle, turn, still]);

  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    // Slide the scene out from under the details panel.
    const perPixel = (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * c.distance) / size.height;
    void c.setFocalOffset(panel && wide ? 172 * perPixel : 0, panel && !wide ? size.height * 0.24 * perPixel : 0, 0, !still);
  }, [panel, wide, size.height, still]);

  useEffect(() => {
    cameraRef.current = {
      center: (id) => {
        const b = layout.blocks.find((x) => x.id === id);
        if (b) void controls.current?.moveTo(b.x, layout.layers[b.layer].y, b.z, !still);
      },
      fit: () => place(angle, !still),
    };
    return () => { cameraRef.current = null; };
  }, [layout, angle, place, still, cameraRef]);

  return <CameraControls ref={controls} makeDefault smoothTime={still ? 0.01 : 0.42} draggingSmoothTime={still ? 0.01 : 0.1} minDistance={4} maxDistance={Math.max(layout.width, layout.height) * 8} maxPolarAngle={Math.PI * 0.62} dollyToCursor />;
}
