"use client";
import { KeyRound, RotateCcw, Table2 } from "lucide-react";
import { motion, useInView, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { SqlCode } from "@/components/db/sql-code";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/controls";
import { cn } from "@/lib/utils";

/** What the editor suggests for the sample database at these two places, and what the query returns. */
const TABLES = [["account_lifetime_value", "analytics, 640 rows"], ["accounts", "identity, 640 rows"], ["addresses", "sales, 896 rows"], ["daily_revenue", "analytics"], ["order_items", "sales, 40K rows"]];
const ON = [["o.account_id = a.id", "Foreign key"], ["a", "identity.accounts"], ["o", "sales.orders"]];
const RESULT = [["Saltmarsh Kitchen", "376"], ["Copper Provisions", "203"], ["Kestrel Roasters", "127"]];

type Frame = { text: string; list?: string[][]; active?: number; done?: true; wait: number };
const typed = (before: string, add: string): Frame[] => [...add].map((_, i) => ({ text: before + add.slice(0, i + 1), wait: 34 }));
const FROM = "SELECT a.name, count(*) AS orders\nFROM sales.orders o\n";
const JOIN = `${FROM}JOIN `, JOINED = `${JOIN}identity.accounts a\n  ON `, WHOLE = `${JOINED}o.account_id = a.id`, END = "\nGROUP BY a.name\nORDER BY orders DESC LIMIT 3;";
const FRAMES: Frame[] = [
  { text: FROM, wait: 500 }, ...typed(FROM, "JOIN "),
  { text: JOIN, list: TABLES, active: 0, wait: 900 }, { text: JOIN, list: TABLES, active: 1, wait: 1100 },
  { text: `${JOIN}identity.accounts`, wait: 350 }, ...typed(`${JOIN}identity.accounts`, " a\n  ON "),
  { text: JOINED, list: ON, active: 0, wait: 1800 },
  { text: WHOLE, wait: 400 }, ...typed(WHOLE, END), { text: WHOLE + END, wait: 500 }, { text: WHOLE + END, done: true, wait: 0 },
];
type Stage = "" | "join" | "on" | "result";
const AT: Record<Exclude<Stage, "">, number> = { join: FRAMES.findIndex((f) => f.list === TABLES && f.active === 1), on: FRAMES.findIndex((f) => f.list === ON), result: FRAMES.length - 1 };
const STAGES = [{ value: "join" as Stage, label: "After JOIN" }, { value: "on" as Stage, label: "After ON" }, { value: "result" as Stage, label: "The result" }];

/** The editor at work. It plays once when it comes into view. With reduced motion, the three moments are there to choose. */
export function JoinDemo() {
  const root = useRef<HTMLElement>(null);
  const seen = useInView(root, { once: true, amount: 0.6 });
  const still = useReducedMotion();
  const [at, setAt] = useState(0);
  const [stopped, setStopped] = useState(false);
  const frame = FRAMES[at];
  const playing = seen && !still && !stopped && at < FRAMES.length - 1;
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setAt((i) => Math.min(i + 1, FRAMES.length - 1)), FRAMES[at].wait);
    return () => clearTimeout(timer);
  }, [playing, at]);

  const lines = frame.text.split("\n");
  const row = lines.length - 1, column = lines[row].length;
  const stage: Stage = at >= AT.result ? "result" : at >= AT.on ? "on" : at >= AT.join ? "join" : "";
  const show = (s: Stage) => { if (s) { setStopped(true); setAt(AT[s]); } };
  return (
    <figure ref={root} className="docs-figure">
      <div className="docs-figure-bar">
        <span className="max-sm:hidden">Writing a join</span>
        <span className="flex items-center gap-1.5 max-sm:w-full">
          <Segmented aria-label="Moment to show" value={stage} onValueChange={show} items={STAGES} className="max-sm:flex-1" />
          <Button variant="ghost" size="icon-sm" aria-label="Play again" title="Play again" disabled={Boolean(still)} onClick={() => { setStopped(false); setAt(0); }}><RotateCcw /></Button>
        </span>
      </div>
      <p className="sr-only">After JOIN, the editor lists the tables linked to orders first, accounts among them. After ON, it offers o.account_id = a.id, the foreign key between the two. The query returns the three accounts with the most orders.</p>
      <div aria-hidden className="relative h-[15.5rem] overflow-hidden px-4 pt-4 font-mono text-xs leading-6 sm:px-5 sm:text-sm">
        <div className="relative">
          <SqlCode sql={frame.text} className="overflow-visible text-xs leading-6 sm:text-sm sm:leading-6" />
          {!frame.done && <span className={cn("absolute h-[1.15rem] w-0.5 translate-y-[3px] bg-verdigris", !playing && "animate-pulse")} style={{ left: `${column}ch`, top: `${row * 1.5}rem` }} />}
          {frame.list && (
            <motion.ul initial={{ opacity: 0, y: -3 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.12 }} className="absolute z-10 w-[17.5rem] overflow-hidden rounded-md bg-raised py-1 text-xs shadow-pop sm:w-[22rem]" style={{ left: `${column}ch`, top: `${(row + 1) * 1.5 + 0.15}rem` }}>
              {frame.list.map(([label, detail], i) => {
                const Icon = detail === "Foreign key" ? KeyRound : Table2;
                return <li key={label} className={cn("flex h-6.5 items-center gap-2 px-2.5 transition-colors", i === frame.active && "bg-verdigris-soft")}><Icon className={cn("size-3.5 shrink-0", detail === "Foreign key" ? "text-verdigris" : "text-ink-3")} /><span className="truncate text-ink">{label}</span><span className="ml-auto truncate font-sans text-ink-2">{detail}</span></li>;
              })}
            </motion.ul>
          )}
        </div>
      </div>
      <div aria-hidden className="h-[7.75rem] border-t border-line text-sm">
        {frame.done ? (
          <table className="w-full"><thead><tr className="h-8 border-b border-line text-left text-xs text-ink-2"><th className="px-4 font-medium sm:px-5">name</th><th className="px-4 text-right font-medium sm:px-5">orders</th></tr></thead>
            <tbody>{RESULT.map(([name, orders], i) => <motion.tr key={name} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.07, duration: 0.2 }} className="h-7.5"><td className="px-4 sm:px-5">{name}</td><td className="tnum px-4 text-right sm:px-5">{orders}</td></motion.tr>)}</tbody></table>
        ) : <p className="flex h-full items-center justify-center text-ink-3">The result appears here</p>}
      </div>
    </figure>
  );
}
