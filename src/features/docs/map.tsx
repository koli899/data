"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { docHref, GROUPS, LEADS_TO, pageAt, type Group, type Slug } from "./pages";

type Line = { from: Slug; to: Slug; path: string; end: [number, number]; loop: boolean };
/** Two short groups share a column, so that all of them fit side by side. */
const COLUMNS: Group["id"][][] = [["start", "local"], ["databases"], ["features"], ["running"]];
const LINKS = Object.entries(LEADS_TO).flatMap(([from, tos]) => tos.map((to) => ({ from: from as Slug, to })));

/** Where an element sits inside the map. Unlike a bounding box, this isn't moved by the entrance animation. */
function boxIn(root: HTMLElement, el: HTMLElement) {
  let x = 0, y = 0;
  for (let at: HTMLElement | null = el; at && at !== root; at = at.offsetParent as HTMLElement | null) { x += at.offsetLeft; y += at.offsetTop; }
  return { left: x, right: x + el.offsetWidth, middle: y + el.offsetHeight / 2 };
}

function drawLines(root: HTMLElement): Line[] {
  const box = (slug: Slug) => boxIn(root, root.querySelector<HTMLElement>(`[data-slug="${slug}"]`)!);
  return LINKS.map(({ from, to }) => {
    const a = box(from), b = box(to);
    let x1: number, x2: number, c1: number, c2: number;
    const loop = Math.abs(a.left - b.left) < 4;
    if (loop) {
      // In the same table, the line makes a loop beside it, on the side that has room.
      const right = a.right + 40 < root.offsetWidth, out = right ? 1 : -1;
      x1 = x2 = right ? a.right : a.left;
      c1 = c2 = x1 + out * Math.min(52, 20 + Math.abs(a.middle - b.middle) / 6);
    } else {
      const forward = a.left < b.left, bend = Math.max(36, Math.abs(b.left - a.left) * 0.3) * (forward ? 1 : -1);
      x1 = forward ? a.right : a.left; x2 = forward ? b.left : b.right;
      c1 = x1 + bend; c2 = x2 - bend;
    }
    return { from, to, path: `M${x1} ${a.middle} C${c1} ${a.middle} ${c2} ${b.middle} ${x2} ${b.middle}`, end: [x2, b.middle], loop };
  });
}

/** The documentation, drawn the way the app draws a database: groups as tables, pages as columns, and lines to where people go next. */
export function DocsMap() {
  const root = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [over, setOver] = useState<Slug | null>(null);
  useEffect(() => {
    const el = root.current!;
    const wide = matchMedia("(min-width: 1024px)");
    const observer = new ResizeObserver(() => setLines(wide.matches ? drawLines(el) : []));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const near = useMemo(() => new Set(over ? LINKS.filter((l) => l.from === over || l.to === over).flatMap((l) => [l.from, l.to]) : []), [over]);
  const page = over && pageAt(over);
  return (
    <div className="docs-map">
      <div ref={root} onPointerLeave={() => setOver(null)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(null); }} className="relative mx-auto grid max-w-7xl gap-5 px-5 py-8 sm:grid-cols-2 sm:items-start md:px-8 lg:grid-cols-4 lg:items-center lg:gap-[clamp(3rem,7vw,6.5rem)] lg:py-12 2xl:max-w-[92rem]">
        <svg aria-hidden className="absolute inset-0 size-full max-lg:hidden" fill="none">
          {/* Loops inside one table only show when asked for. All at once they hide the lines that matter. */}
          {lines.filter((l) => !l.loop).map((l, i) => {
            const lit = over !== null && (l.from === over || l.to === over);
            return <path key={`${l.from}>${l.to}`} d={l.path} pathLength={1} className="docs-map-line" style={{ animationDelay: `${420 + i * 16}ms` }} stroke="var(--line-strong)" strokeWidth="1.25" opacity={over && !lit ? 0.35 : 1} />;
          })}
          {lines.filter((l) => l.from === over || l.to === over).map((l) => <g key={`${l.from}>${l.to}`}><path d={l.path} stroke="var(--verdigris)" strokeWidth="1.75" strokeDasharray="6 4" className="animate-[edge-flow_1.1s_linear_infinite]" /><circle cx={l.end[0]} cy={l.end[1]} r="3.5" fill="var(--verdigris)" /></g>)}
        </svg>
        {COLUMNS.map((column) => (
          <div key={column[0]} className="grid gap-5 lg:gap-7">
            {GROUPS.filter((g) => column.includes(g.id)).map((g, i) => (
              <section key={g.id} aria-labelledby={`map-${g.id}`} className="rise relative overflow-hidden rounded-lg bg-panel shadow-[0_0_0_1px_var(--line-strong),var(--shadow-lift)]" style={{ animationDelay: `${120 + i * 70}ms` }}>
                <h2 id={`map-${g.id}`} className="flex h-11 items-center gap-2.5 border-b border-line-strong px-3.5 text-lg font-semibold" style={{ background: `color-mix(in oklab, ${g.color} 14%, var(--panel))` }}><span aria-hidden className="h-3 w-3.5 -skew-x-[24deg] rounded-[2px]" style={{ background: g.color }} />{g.title}</h2>
                <ul className="divide-y divide-line">
                  {g.pages.map((p) => (
                    <li key={p.slug} data-slug={p.slug}>
                      <Link href={docHref(p.slug)} onPointerEnter={() => setOver(p.slug)} onFocus={() => setOver(p.slug)} className={cn("focus-inset block px-3.5 py-2.5 transition-[background-color,opacity] duration-150 lg:py-2", p.slug === over ? "bg-verdigris-soft" : "hover:bg-hover", over && !near.has(p.slug) && p.slug !== over && "lg:opacity-55")}>
                        <span className="block text-base font-medium leading-6">{p.title}</span>
                        <span className="block text-sm text-ink-2 lg:hidden">{p.about}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ))}
      </div>
      <p aria-hidden className="h-12 px-5 text-center text-base text-ink-2 max-lg:hidden"><span className="bg-sunken px-2 py-1">{page ? <><b className="font-semibold text-ink">{page.title}.</b> {page.about}</> : "Point at a page to see what it’s about and where it leads."}</span></p>
    </div>
  );
}
