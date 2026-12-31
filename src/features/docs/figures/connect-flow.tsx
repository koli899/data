"use client";
import { Cable, Database, FileText, Laptop, ServerCog, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { Segmented } from "@/components/ui/controls";
import { cn } from "@/lib/utils";
import { BRAND } from "@/shared/brand";

type Case = "server" | "helper" | "copy";
const CASES: { value: Case; label: string }[] = [{ value: "server", label: "On a server" }, { value: "helper", label: "On this computer" }, { value: "copy", label: "Copy in the browser" }];

/** Across, 0 to 100. Down, pixels: the drawing gets wider with the page but not taller. */
const HEIGHT = 292, TOP = 48, BOTTOM = 176;
const LEFT = 17, MIDDLE = 50, RIGHT = 83;
const UP = `M${LEFT} ${BOTTOM} C${LEFT} 104 30 ${TOP} ${MIDDLE} ${TOP}`;
const WIRES: Record<Case, { path: string; at: [number, number] }[]> = {
  server: [{ path: UP, at: [26, 88] }, { path: `M${MIDDLE} ${TOP} C70 ${TOP} ${RIGHT} 104 ${RIGHT} ${BOTTOM}`, at: [74, 88] }],
  helper: [{ path: `M${LEFT} ${BOTTOM} L${MIDDLE} ${BOTTOM}`, at: [33.5, BOTTOM] }, { path: `M${MIDDLE} ${BOTTOM} L${RIGHT} ${BOTTOM}`, at: [66.5, BOTTOM] }],
  copy: [{ path: `M${LEFT} ${BOTTOM} L${RIGHT} ${BOTTOM}`, at: [MIDDLE, BOTTOM] }],
};
const STORY: Record<Case, string[]> = {
  server: ["Your browser asks the server for a page of rows. It doesn’t send the database’s password, because it doesn’t have it.", "The server connects to the database, runs the query read-only and sends the rows back."],
  helper: [`Your browser talks to the helper, a small program that you start yourself. The ${BRAND.name} server only delivers the page.`, "The helper passes the queries on to the database beside it. Your rows never leave your computer."],
  copy: ["Your browser reads the backup or the structure you give it and keeps that copy for itself. Nothing is sent to the server."],
};
const spring = { type: "spring", stiffness: 260, damping: 30 } as const;

function Stop({ icon: Icon, title, text, x, y, dim }: { icon: LucideIcon; title: string; text: string; x: number; y: number; dim?: boolean }) {
  return (
    <motion.div initial={false} animate={{ opacity: dim ? 0.45 : 1 }} className="absolute w-28 -translate-x-1/2 text-center sm:w-40" style={{ left: `${x}%`, top: y - 26 }}>
      <span className={cn("mx-auto flex size-13 items-center justify-center rounded-xl bg-raised transition-[color,box-shadow] duration-300", dim ? "text-ink-3 shadow-[0_0_0_1px_var(--line-strong)]" : "text-verdigris shadow-[0_0_0_1px_var(--verdigris-line),var(--shadow-lift)]")}><Icon className="size-5.5" aria-hidden /></span>
      <span className="mt-2 block text-sm font-semibold leading-tight text-ink">{title}</span>
      <span className="mt-0.5 block text-xs leading-tight text-ink-2">{text}</span>
    </motion.div>
  );
}

const Count = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={cn("flex size-5.5 shrink-0 items-center justify-center rounded-full bg-verdigris text-xs font-semibold text-canvas", className)}>{children}</span>
);

/** The path a request takes. What matters is where the frame ends: that is what "localhost" means. */
export function ConnectFlow({ start = "server" }: { start?: Case }) {
  const [now, setNow] = useState<Case>(start);
  const outside = now === "server";
  return (
    <figure className="docs-figure">
      <div className="docs-figure-bar">
        <span className="max-sm:hidden">Where is your database?</span>
        <Segmented aria-label="Where is your database?" value={now} onValueChange={setNow} items={CASES} className="max-sm:w-full" />
      </div>
      <div aria-hidden className="relative" style={{ height: HEIGHT }}>
        <motion.div initial={false} animate={{ width: outside ? "31%" : "97%" }} transition={spring} className="absolute left-[1.5%] rounded-xl border border-dashed border-line-strong bg-sunken" style={{ top: BOTTOM - 44, height: 122 }}>
          <span className="absolute left-3 top-full whitespace-nowrap pt-1.5 text-xs font-medium text-ink-2">Your computer</span>
        </motion.div>
        <svg viewBox={`0 0 100 ${HEIGHT}`} preserveAspectRatio="none" className="absolute inset-0 size-full" fill="none">
          {!outside && <path d={UP} stroke="var(--line-strong)" strokeWidth="1.5" strokeDasharray="2 5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
          {WIRES[now].map(({ path }) => <path key={path} d={path} stroke="var(--verdigris)" strokeWidth="1.75" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" className="animate-[edge-flow_1.1s_linear_infinite]" />)}
        </svg>
        <Stop icon={ServerCog} title={`${BRAND.name} server`} text={outside ? "connects for you" : "sends only the page"} x={MIDDLE} y={TOP} dim={!outside} />
        <Stop icon={Laptop} title="Your browser" text="shows the rows" x={LEFT} y={BOTTOM} />
        <AnimatePresence initial={false}>
          {now === "helper" && <motion.div key="helper" className="absolute inset-0" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }}><Stop icon={Cable} title="The helper" text="you start it" x={MIDDLE} y={BOTTOM} /></motion.div>}
        </AnimatePresence>
        <Stop icon={now === "copy" ? FileText : Database} title={now === "copy" ? "Backup or structure" : "Your database"} text={outside ? "on its own server" : now === "helper" ? "on localhost" : "read once"} x={RIGHT} y={BOTTOM} />
        {WIRES[now].map(({ at: [x, y] }, i) => <motion.span key={`${now}${i}`} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} transition={{ ...spring, delay: 0.08 + i * 0.08 }} className="absolute" style={{ left: `calc(${x}% - 11px)`, top: y - 11 }}><Count className="ring-4 ring-panel">{i + 1}</Count></motion.span>)}
      </div>
      {/* All three are laid over each other, so the page below stays where it is. */}
      <figcaption className="grid border-t border-line px-4 py-4 sm:px-5" aria-live="polite">
        {CASES.map(({ value }) => (
          <ol key={value} aria-hidden={value !== now} className={cn("col-start-1 row-start-1 grid content-start gap-3 text-sm text-ink-2 transition-opacity duration-200 sm:text-base", value !== now && "invisible opacity-0")}>
            {STORY[value].map((text, i) => <li key={text} className="flex gap-3"><Count>{i + 1}</Count><span>{text}</span></li>)}
          </ol>
        ))}
      </figcaption>
    </figure>
  );
}
