"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { tableHref } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { indexSnapshot, schemaColor } from "@/shared/derive";
import { formatBytes, formatCompact, plural } from "@/shared/format";
import type { DatabaseSnapshot, TableMeta } from "@/shared/metadata";
import { capital, termsFor } from "@/shared/terms";

export type Metric = "size" | "rows";
type Segment = { key: string; table: TableMeta | null; label: string; value: number; folded: number; x0: number; x1: number };
type Band = { schema: string; color: string; total: number; tables: number; y0: number; y1: number; segments: Segment[] };

const GAP = 2;
const MIN_SEGMENT = 13;
const FOLD = 46;
const measure = (t: TableMeta, metric: Metric) => Math.max(0, (metric === "size" ? t.sizeBytes : t.rowEstimate) ?? 0);

/** Each schema is a layer, as thick as its share. Each table is a block, as wide as its share of the layer. */
export function buildBands(snapshot: DatabaseSnapshot, metric: Metric, width: number, height: number): Band[] {
  const { schemaOrder } = indexSnapshot(snapshot);
  const groups = [...Map.groupBy(snapshot.tables, (t) => t.schema)]
    .map(([schema, tables]) => ({ schema, tables, total: tables.reduce((n, t) => n + measure(t, metric), 0) }))
    .sort((a, b) => b.total - a.total);
  const kept = groups.slice(0, 7);
  const rest = groups.slice(7);
  if (rest.length) kept.push({ schema: `${rest.length} more schemas`, tables: rest.flatMap((g) => g.tables), total: rest.reduce((n, g) => n + g.total, 0) });
  const sum = kept.reduce((n, g) => n + g.total, 0) || 1;
  const min = Math.min(44, height / kept.length);
  const free = height - min * kept.length;
  let y = 0;
  return kept.map((g) => {
    const thickness = min + free * (g.total / sum);
    const band: Band = { schema: g.schema, color: schemaColor(schemaOrder, g.schema), total: g.total, tables: g.tables.length, y0: y, y1: y + thickness, segments: [] };
    y += thickness;
    const sorted = [...g.tables].sort((a, b) => measure(b, metric) - measure(a, metric));
    const scale = (list: TableMeta[], room: number) => {
      const total = list.reduce((n, t) => n + measure(t, metric), 0);
      return list.map((t) => (total ? (measure(t, metric) / total) * room : room / list.length));
    };
    // Tables too thin to click are folded into one block at the end.
    let shown = sorted;
    let room = width;
    let widths = scale(shown, room);
    while (shown.length > 1 && widths.at(-1)! < MIN_SEGMENT) {
      shown = shown.slice(0, -1);
      room = width - FOLD;
      widths = scale(shown, room);
    }
    let x = 0;
    shown.forEach((t, i) => {
      band.segments.push({ key: t.id, table: t, label: t.name, value: measure(t, metric), folded: 0, x0: x, x1: x + widths[i] });
      x += widths[i];
    });
    const folded = sorted.slice(shown.length);
    if (folded.length) band.segments.push({ key: `${g.schema}:rest`, table: null, label: `+${folded.length}`, value: folded.reduce((n, t) => n + measure(t, metric), 0), folded: folded.length, x0: width - FOLD, x1: width });
    return band;
  });
}

/** A gentle, repeatable unevenness, so the layers look laid down rather than drawn with a ruler. */
const drift = (edge: number, x: number) => Math.sin(x / 148 + edge * 2.1) * 2.6 + Math.sin(x / 61 + edge * 4.7) * 1.1;

function blockPath(band: Band, seg: Segment, index: number, last: boolean, bottom: boolean) {
  const x0 = seg.x0 + (seg.x0 > 0 ? GAP / 2 : 0), x1 = seg.x1 - GAP / 2;
  const lean = 5; // The joints between blocks lean slightly, like cracks in rock.
  const top = (x: number) => band.y0 + 5 + drift(index, x);
  const base = (x: number) => (bottom ? band.y1 : band.y1 + 5 + drift(index + 1, x) - GAP);
  const points: string[] = [];
  const left = seg.x0 > 0 ? lean : 0, right = last ? 0 : lean;
  const steps = Math.max(2, Math.ceil((x1 - x0) / 16));
  for (let i = 0; i <= steps; i++) { const x = x0 + left / 2 + ((x1 + right / 2 - x0 - left / 2) * i) / steps; points.push(`${x.toFixed(1)} ${top(x).toFixed(1)}`); }
  for (let i = steps; i >= 0; i--) { const x = x0 - left / 2 + ((x1 - right / 2 - x0 + left / 2) * i) / steps; points.push(`${x.toFixed(1)} ${base(x).toFixed(1)}`); }
  return `M${points.join("L")}Z`;
}

export function CrossSection({ snapshot, connectionId, metric }: { snapshot: DatabaseSnapshot; connectionId: string; metric: Metric }) {
  const router = useRouter();
  const words = termsFor(snapshot.engine);
  const text = (metric: Metric, value: number) => (metric === "size" ? formatBytes(value) : `${formatCompact(value)} ${words.rows}`);
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<{ seg: Segment; band: Band; x: number; y: number } | null>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    if (frame.current) observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  const schemas = new Set(snapshot.tables.map((t) => t.schema)).size;
  const height = Math.min(430, Math.max(190, Math.min(schemas, 8) * 68));
  const bands = useMemo(() => (width ? buildBands(snapshot, metric, width, height) : []), [snapshot, metric, width, height]);
  const { neighbours } = indexSnapshot(snapshot);
  const near = hover?.seg.table ? neighbours.get(hover.seg.table.id) : undefined;
  const href = (seg: Segment, band: Band) => (seg.table ? tableHref(connectionId, seg.table.id) : `/db/${connectionId}/tables?${new URLSearchParams({ schema: band.schema })}`);
  const point = (e: MouseEvent, seg: Segment, band: Band) => {
    const box = frame.current!.getBoundingClientRect();
    setHover({ seg, band, x: e.clientX - box.left, y: e.clientY - box.top });
  };

  return (
    <div className="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-x-3 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
      <div className="relative" style={{ height: height + 6 }}>
        {bands.map((b) => (
          <div key={b.schema} className="absolute inset-x-0 flex flex-col justify-center text-right transition-[top,height] duration-500" style={{ top: b.y0 + 4, height: b.y1 - b.y0 }}>
            <span className="truncate text-sm font-medium">{b.schema}</span>
            <span className="tnum truncate text-xs text-ink-3">{metric === "size" ? formatBytes(b.total) : formatCompact(b.total)}</span>
          </div>
        ))}
      </div>
      <div ref={frame} className="relative" style={{ height: height + 6 }} onMouseLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={height + 6} className="block overflow-hidden rounded-b-md" role="group" aria-label={`${capital(words.tables)} by ${metric === "size" ? "size on disk" : `number of ${words.rows}`}${words.schema === "schema" ? ", one layer per schema" : ""}`}>
            {bands.map((band, i) => (
              <g key={band.schema} className="stratum" style={{ animationDelay: `${i * 90}ms` }}>
                {band.segments.map((seg, k) => {
                  const on = hover?.seg.key === seg.key;
                  const linked = Boolean(seg.table && near?.has(seg.table.id));
                  const wide = seg.x1 - seg.x0, tall = band.y1 - band.y0;
                  const named = wide > seg.label.length * 6.9 + 18;
                  const mix = on ? 58 : linked ? 44 : hover ? 15 : 28 - Math.min(k, 5) * 1.6;
                  return (
                    <a key={seg.key} href={href(seg, band)} className="outline-none [&:focus-visible>path]:stroke-verdigris"
                      aria-label={seg.table ? `${seg.table.id}, ${text(metric, seg.value)}` : `${seg.folded} smaller ${words.tables} in ${band.schema}`}
                      onClick={(e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); router.push(href(seg, band)); }}
                      onMouseMove={(e) => point(e, seg, band)} onFocus={() => setHover({ seg, band, x: (seg.x0 + seg.x1) / 2, y: band.y0 + 8 })} onBlur={() => setHover(null)}>
                      <path d={blockPath(band, seg, i, k === band.segments.length - 1, i === bands.length - 1)} strokeWidth={2} stroke="transparent"
                        style={{ fill: `color-mix(in oklab, ${band.color} ${mix}%, var(--panel))`, transition: "fill 160ms" }} />
                      {named && (
                        <text x={seg.x0 + 11} y={(band.y0 + band.y1) / 2 + (tall > 62 ? 1 : 8)} className={cn("pointer-events-none fill-ink text-xs transition-opacity", hover && !on && !linked && "opacity-45")}>
                          <tspan className="font-medium">{seg.label}</tspan>
                          {tall > 62 && seg.table && <tspan x={seg.x0 + 11} dy="17" className="fill-ink-2">{text(metric, seg.value)}</tspan>}
                        </text>
                      )}
                    </a>
                  );
                })}
              </g>
            ))}
          </svg>
        )}
        {hover && (
          <div role="status" className="pointer-events-none absolute z-10 w-52 rounded-lg bg-raised p-2.5 shadow-pop" style={{ left: Math.min(Math.max(hover.x + 14, 0), Math.max(0, width - 212)), top: hover.y > height * 0.55 ? hover.y - 86 : hover.y + 16 }}>
            <p className="truncate text-sm font-medium">{hover.seg.table?.name ?? plural(hover.seg.folded, `smaller ${words.table}`)}</p>
            <p className="tnum text-xs text-ink-2">
              {hover.seg.table ? [hover.seg.table.rowEstimate !== null && `~${formatCompact(hover.seg.table.rowEstimate)} ${words.rows}`, hover.seg.table.sizeBytes !== null && formatBytes(hover.seg.table.sizeBytes)].filter(Boolean).join(", ") : text(metric, hover.seg.value)}
            </p>
            {hover.seg.table && <p className="mt-0.5 text-xs text-ink-3">{near?.size ? `Connected to ${plural(near.size, words.table)}` : "No connections"}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
