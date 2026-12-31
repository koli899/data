"use client";
import { ArrowUp, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { cn } from "@/lib/utils";

export type Heading = { id: string; title: string; under: boolean };

/** The header covers this much of the page. */
const COVERED = 72;

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Lights a heading up for a moment, so the eye finds it after a jump. */
function light(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.removeAttribute("data-found");
  void el.offsetWidth; // Without this, setting it again wouldn't start the animation again.
  el.setAttribute("data-found", "");
}

/** Goes to a heading on this page, and puts it in the address so that it can be copied. */
export function goTo(id: string) {
  const target = document.getElementById(id);
  if (!target) return false;
  history.pushState(null, "", `#${id}`);
  target.scrollIntoView({ behavior: still() ? "auto" : "smooth" });
  target.querySelector<HTMLElement>("h2, h3")?.focus({ preventScroll: true });
  light(id);
  return true;
}
const follow = (e: MouseEvent, id: string) => {
  if (!e.metaKey && !e.ctrlKey && !e.shiftKey && goTo(id)) e.preventDefault();
};

/** Which headings have something on the screen, from the first to the last. */
function useVisible(headings: Heading[]) {
  const [range, setRange] = useState<[number, number]>([0, 0]);
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const tops = headings.map((h) => document.getElementById(h.id)?.getBoundingClientRect().top ?? Infinity);
      const first = Math.max(0, tops.findLastIndex((top) => top <= COVERED + 24));
      const last = Math.max(first, tops.findLastIndex((top) => top < innerHeight - 120));
      setRange((r) => (r[0] === first && r[1] === last ? r : [first, last]));
    };
    const later = () => { frame ||= requestAnimationFrame(read); };
    later();
    addEventListener("scroll", later, { passive: true });
    addEventListener("resize", later);
    return () => { cancelAnimationFrame(frame); removeEventListener("scroll", later); removeEventListener("resize", later); };
  }, [headings]);
  return range;
}

/** The headings of a page. The mark on the line covers what is on the screen. */
export function OnThisPage({ headings }: { headings: Heading[] }) {
  const [first, last] = useVisible(headings);
  const list = useRef<HTMLUListElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  // Someone who came from a link to a heading.
  useEffect(() => light(decodeURIComponent(location.hash.slice(1))), []);
  useEffect(() => {
    const items = list.current?.children;
    const a = items?.[first] as HTMLElement | undefined, b = items?.[last] as HTMLElement | undefined;
    if (!mark.current || !a || !b) return;
    mark.current.style.top = `${a.offsetTop}px`;
    mark.current.style.height = `${b.offsetTop + b.offsetHeight - a.offsetTop}px`;
  }, [first, last, headings]);
  return (
    <nav aria-label="On this page">
      <h2 className="mb-2.5 text-sm font-semibold">On this page</h2>
      <div className="relative">
        <span aria-hidden className="absolute inset-y-0 left-0 w-px bg-line-strong" />
        <span ref={mark} aria-hidden className="absolute -left-px w-[3px] rounded-full bg-verdigris transition-[top,height] duration-300 ease-out" />
        <ul ref={list}>
          {headings.map((h, i) => <li key={h.id}><a href={`#${h.id}`} onClick={(e) => follow(e, h.id)} className={cn("block py-1 pr-2 text-sm transition-colors hover:text-ink", h.under ? "pl-7" : "pl-4", i >= first && i <= last ? "text-ink" : "text-ink-2")}>{h.title}</a></li>)}
        </ul>
      </div>
      <a href="#top" onClick={(e) => { e.preventDefault(); scrollTo({ top: 0, behavior: still() ? "auto" : "smooth" }); }} className={cn("mt-4 flex items-center gap-1.5 pl-4 text-sm text-ink-2 transition-opacity duration-200 hover:text-ink", first === 0 && "pointer-events-none opacity-0")} tabIndex={first === 0 ? -1 : undefined}><ArrowUp className="size-3.5" aria-hidden /> Back to the top</a>
    </nav>
  );
}

/** The same list for screens without room beside the text. */
export function OnThisPageFold({ headings, className }: { headings: Heading[]; className?: string }) {
  return (
    <details className={cn("group rounded-lg border border-line-strong bg-panel", className)}>
      <summary className="flex h-11 cursor-pointer list-none items-center justify-between rounded-lg px-4 text-base font-medium [&::-webkit-details-marker]:hidden">On this page<ChevronDown aria-hidden className="size-4 text-ink-3 transition-transform duration-200 group-open:rotate-180" /></summary>
      <ul className="border-t border-line px-4 py-2">{headings.map((h) => <li key={h.id}><a href={`#${h.id}`} onClick={(e) => { e.currentTarget.closest("details")?.removeAttribute("open"); follow(e, h.id); }} className={cn("block py-1.5 text-base text-ink-2 hover:text-ink", h.under && "pl-4")}>{h.title}</a></li>)}</ul>
    </details>
  );
}
