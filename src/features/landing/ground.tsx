"use client";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useRef } from "react";
import { cn } from "@/lib/utils";
import { formatCompact } from "@/shared/format";
import { SAMPLE } from "./slabs";

gsap.registerPlugin(useGSAP, ScrollTrigger);

/** From the top down. Neighbouring colours are kept apart. */
const LAYERS = (["identity", "catalog", "analytics", "logistics", "sales"] as const).map((name) => SAMPLE.find((s) => s.schema === name)!);

/** Puts text on the page's left or right margin from inside an element that is half the screen wide. */
export const MARGIN_LEFT = "pl-5 md:pl-[max(2rem,calc(100%-38rem))] 2xl:pl-[max(2rem,calc(100%-44rem))]";
export const MARGIN_RIGHT = "pr-5 md:pr-[max(2rem,calc(100%-38rem))] 2xl:pr-[max(2rem,calc(100%-44rem))]";

/** The page stands on the sample database: a layer for each schema. Layers slide in from either side, line up on the page's centre line, then slip apart as they leave. */
export function Ground({ className, layers = LAYERS.length }: { className?: string; layers?: number }) {
  const root = useRef<HTMLDivElement>(null);
  useGSAP(() => {
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.utils.toArray<HTMLElement>("[data-band]").forEach((band, i) => {
        const side = i % 2 ? 1 : -1;
        // How far up the screen the layer already is before any scrolling: 0 at the bottom edge, 1 at the top.
        const opening = 1 - (band.getBoundingClientRect().top + scrollY) / innerHeight;
        const line = gsap.timeline({ scrollTrigger: { trigger: band, start: "top bottom", end: "bottom top", scrub: 0.4 } });
        if (opening <= 0) line.fromTo(band, { xPercent: 12 * side }, { xPercent: 0, ease: "power1.out", duration: 0.28 }, 0); // The rest slide in from the stylesheet.
        const leave = gsap.utils.clamp(0.5, 0.8, opening + 0.05);
        line.fromTo(band, { xPercent: 0 }, { xPercent: -11 * side, ease: "power1.in", duration: 1 - leave, immediateRender: false }, leave);
      });
    });
  }, { scope: root });
  return (
    <div ref={root} aria-hidden className={cn("flex flex-col gap-1 overflow-hidden", className)}>
      {LAYERS.slice(0, layers).map((s, i) => {
        const half = Math.floor(s.tables.length / 2);
        return (
          <div key={s.schema} data-band style={{ flex: `1 0 clamp(${42 + i * 4}px, ${6 + i * 0.8}vh, ${64 + i * 10}px)` }}>
            <div className="band-in grid h-full grid-cols-2" style={{ "--from": i % 2 ? "12%" : "-12%", animationDelay: `${120 + i * 70}ms` } as React.CSSProperties}>
              {[s.tables.slice(0, half), s.tables.slice(half)].map((tables, side) => (
                <div key={side} className="flex min-w-0">
                  {tables.map(([name, kb, rows], k) => {
                    const first = !side && !k, last = side === 1 && k === tables.length - 1;
                    return (
                      <div key={name} style={{ flexGrow: Math.sqrt(kb), flexBasis: 0, backgroundColor: `color-mix(in oklab, ${s.color} ${48 + i * 3 - (side * half + k) * 5}%, var(--canvas))` }}
                        className={cn("band-cell relative flex min-w-0 items-center gap-3 px-[18px] text-xs md:text-sm", !first && "border-l-2 border-canvas", k > 0 && "max-md:hidden",
                          first && ["before:absolute before:inset-y-0 before:right-[calc(100%-1px)] before:w-[14vw] before:bg-inherit", MARGIN_LEFT], last && ["after:absolute after:inset-y-0 after:left-[calc(100%-1px)] after:w-[14vw] after:bg-inherit", MARGIN_RIGHT])}>
                        <span className="truncate font-medium text-ink">{name}</span><span className="tnum ml-auto shrink-0 text-ink max-lg:hidden">{formatCompact(rows)}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
