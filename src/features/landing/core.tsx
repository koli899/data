"use client";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { MARGIN_LEFT, MARGIN_RIGHT } from "./ground";
import { LinksSlab, RowsSlab, TableSlab, WholeSlab } from "./slabs";

gsap.registerPlugin(useGSAP, ScrollTrigger);

const STEPS = [
  { title: "Start with the whole thing", text: "Every schema is a layer, as thick as the data in it. You can see at a glance where the weight sits and which tables carry it.", facts: [["5", "schemas"], ["22", "tables"], ["33 MB", "in all"]], tint: "var(--series-3)", Slab: WholeSlab },
  { title: "Open any table", text: "Columns, types, keys, indexes and constraints come straight from the database’s own catalog, so they match what is really there.", facts: [["9", "columns"], ["4", "indexes"], ["6", "relationships"]], tint: "var(--series-2)", Slab: TableSlab },
  { title: "Follow the keys", text: "Foreign keys become lines you can trace. Pick a table and everything it touches lights up, across schemas and through views.", facts: [["24", "foreign keys"], ["4", "views"], ["5", "schemas joined"]], tint: "var(--series-1)", Slab: LinksSlab },
  { title: "Get down to the records", text: "Filter, sort and search inside the database, a page at a time. Click a foreign key to open the row it points to.", facts: [["16,000", "orders"], ["160", "pages"], ["100", "rows at a time"]], tint: "var(--series-5)", Slab: RowsSlab },
];

/** Distances in screen heights: how early the first sheet starts to rise, and how much scrolling each step gets. */
const LEAD = 0.7;
const STEP = 0.45;
const TOTAL = LEAD + STEP * STEPS.length;
const HEADER = 56;

const wash = (tint: string, strength: number) => `color-mix(in oklab, ${tint} ${strength}%, var(--canvas))`;

const Facts = ({ facts }: { facts: string[][] }) => (
  <dl className="flex flex-wrap gap-x-9 gap-y-3">{facts.map(([value, label]) => <div key={label} className="flex flex-col-reverse"><dt className="text-sm text-ink-2">{label}</dt><dd className="tnum text-xl font-semibold tracking-tight">{value}</dd></div>)}</dl>
);

/** Bare rock behind the sheets. It gets denser with depth, and takes on the colour of the step. */
const Bedrock = ({ tint, className }: { tint: string; className?: string }) => (
  <div aria-hidden className={cn("absolute inset-0 flex flex-col gap-1 overflow-hidden bg-canvas", className)}>
    {[16, 20, 24, 29, 35].map((strength, i) => <div key={strength} className="transition-[background-color] duration-700" style={{ flexGrow: 5 - i * 0.7, background: wash(tint, strength) }} />)}
  </div>
);

/** Four sheets in a stack. The section holds still while scrolling pulls each one out to face you, then puts it back. */
export function Core() {
  const root = useRef<HTMLElement>(null);
  const trigger = useRef<ScrollTrigger | null>(null);
  const [active, setActive] = useState(0);

  useGSAP(() => {
    const media = gsap.matchMedia();
    media.add("(min-width: 1024px) and (prefers-reduced-motion: no-preference)", () => {
      const sheets = gsap.utils.toArray<HTMLElement>("[data-sheet]");
      const rest = (i: number) => ({ rotationX: 58, rotationZ: -34, yPercent: 38 + (sheets.length - 1 - i) * 12, z: 0, scale: 0.74, zIndex: sheets.length - i });
      const front = { rotationX: 0, rotationZ: 0, yPercent: -14, z: 240, scale: 1 - 240 / 1700, zIndex: 20 };
      sheets.forEach((s, i) => gsap.set(s, rest(i)));
      const line = gsap.timeline({
        defaults: { ease: "power2.inOut", duration: 0.22 },
        scrollTrigger: {
          trigger: root.current, start: () => `top ${innerHeight * LEAD + HEADER}px`, end: "bottom bottom", scrub: 0.35, invalidateOnRefresh: true,
          onUpdate: (self) => setActive(gsap.utils.clamp(0, STEPS.length - 1, Math.floor((self.progress * TOTAL - LEAD) / STEP))),
        },
      });
      trigger.current = line.scrollTrigger!;
      sheets.forEach((s, i) => {
        const at = LEAD + i * STEP;
        // The next sheet arrives over the one before it, so the stage is never empty.
        line.to(s, i ? front : { ...front, duration: 0.34 }, i ? at - 0.17 : 0.04);
        if (i === 2) line.fromTo(s.querySelectorAll(".slab-link"), { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.14, stagger: 0.02, ease: "none" }, at + 0.04);
        if (i < sheets.length - 1) line.to(s, rest(i), at + STEP - 0.08);
      });
      line.fromTo("[data-depth]", { scaleY: 0 }, { scaleY: 1, ease: "none", duration: TOTAL - LEAD }, LEAD);
      line.set({}, {}, TOTAL); // One unit of time is one screen of scrolling.
      return () => { trigger.current = null; };
    });
  }, { scope: root });

  const goTo = (i: number) => {
    const at = trigger.current;
    if (at) scrollTo({ top: at.start + (LEAD + STEP * (i + 0.5)) * innerHeight, behavior: "smooth" });
  };

  return (
    <section ref={root} aria-label="What you can see" className="relative mt-1 lg:h-[calc(100dvh-3.5rem+180vh)] lg:motion-reduce:h-auto">
      {/* Wide screens: everything stays in view, and scrolling moves through it. */}
      <div className="sticky top-14 grid h-[calc(100dvh-3.5rem)] min-h-[34rem] grid-cols-2 overflow-hidden transition-[background-color] duration-700 max-lg:hidden motion-reduce:hidden" style={{ background: wash(STEPS[active].tint, 8) }}>
        <div className={cn("flex items-center pr-10", MARGIN_LEFT)}>
          <div className="relative w-full py-3 pl-8">
            <div aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-line-strong"><div data-depth className="size-full origin-top bg-ink" /></div>
            <ol className="space-y-1">
              {STEPS.map(({ title, text, facts }, i) => (
                <li key={title}>
                  <h2>
                    <button type="button" aria-expanded={i === active} onClick={() => goTo(i)}
                      className={cn("rounded-md py-2 text-left font-semibold tracking-[-0.025em] transition-[font-size,color] duration-500 ease-out", i === active ? "text-[clamp(1.75rem,2.5vw,2.6rem)] leading-[1.1] text-ink" : "text-[clamp(1.2rem,1.5vw,1.5rem)] leading-[1.25] text-ink-2 hover:text-ink")}>
                      {title}
                    </button>
                  </h2>
                  <div className={cn("grid transition-[grid-template-rows,opacity,visibility] duration-500 ease-out", i === active ? "grid-rows-[1fr] opacity-100" : "invisible grid-rows-[0fr] opacity-0")}>
                    <div className="overflow-hidden">
                      <p className="max-w-[46ch] text-pretty pt-1 text-lg text-ink-2 2xl:text-xl 2xl:leading-relaxed">{text}</p>
                      <div className="pb-6 pt-5"><Facts facts={facts} /></div>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
        <div aria-hidden className={cn("relative flex items-center pl-5", MARGIN_RIGHT)}>
          <Bedrock tint={STEPS[active].tint} />
          {/* Facing you, a sheet covers this box exactly, so it sits under the diagram above. */}
          <div className="relative aspect-[3/2] w-[min(100%,94dvh)] [perspective:1700px]">
            <div className="absolute inset-0 [transform-style:preserve-3d]">
              {STEPS.map(({ title, Slab }) => <div key={title} data-sheet className="absolute inset-0 will-change-transform"><Slab /></div>)}
            </div>
          </div>
        </div>
      </div>

      {/* Phones, tablets, and anyone who asked for less motion: the same four, one after another. */}
      <ol className="mx-auto max-w-7xl space-y-14 px-5 py-16 md:px-8 lg:hidden lg:motion-reduce:block">
        {STEPS.map(({ title, text, facts, tint, Slab }) => (
          <li key={title} data-step className="md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] md:items-center md:gap-10">
            <div>
              <h2 className="text-balance text-[clamp(1.6rem,3.2vw,2.35rem)] font-semibold leading-[1.12] tracking-[-0.025em]">{title}</h2>
              <p className="mb-5 mt-3 max-w-[44ch] text-pretty text-lg text-ink-2">{text}</p>
              <Facts facts={facts} />
            </div>
            <div aria-hidden className="relative overflow-hidden rounded-xl p-4 max-md:mt-6 sm:p-8">
              <Bedrock tint={tint} />
              <div className="relative aspect-[4/3] lg:aspect-[3/2]"><Slab /></div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
