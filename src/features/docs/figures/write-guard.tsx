"use client";
import { CircleCheck, CircleHelp, Lock, PencilLine, TriangleAlert } from "lucide-react";
import { motion } from "motion/react";
import { useId, useState } from "react";
import { Switch } from "@/components/ui/controls";
import { cn } from "@/lib/utils";
import { verdict } from "./verdict";

export const EXAMPLES = [
  { label: "Read", sql: "SELECT status, count(*)\nFROM sales.orders\nGROUP BY status;" },
  { label: "Change one row", sql: "UPDATE sales.orders\nSET status = 'shipped'\nWHERE id = 1042;" },
  { label: "Delete everything", sql: "DELETE FROM sales.orders;" },
  { label: "A delete in disguise", sql: "WITH old AS (\n  DELETE FROM sales.orders WHERE id < 100 RETURNING id\n)\nSELECT count(*) FROM old;" },
];
const SAYS = {
  nothing: { icon: PencilLine, tone: "text-ink-3", back: "bg-sunken", title: "Nothing to run", text: "Type a statement, or choose an example." },
  runs: { icon: CircleCheck, tone: "text-ok", back: "bg-ok-soft", title: "Runs right away", text: "It only reads, so there is nothing to confirm." },
  refused: { icon: Lock, tone: "text-danger", back: "bg-danger-soft", title: "Refused", text: "It would change the database, and this connection only reads." },
  asks: { icon: CircleHelp, tone: "text-verdigris", back: "bg-verdigris-soft", title: "Asks first", text: "It runs after you confirm it, and takes effect right away." },
  warns: { icon: TriangleAlert, tone: "text-warn", back: "bg-warn-soft", title: "Warns, then asks", text: "It can remove data or rewrite a whole table, and there is no undo." },
} as const;

/** The app's own check, to try out. Nothing here is sent anywhere. */
export function WriteGuard() {
  const id = useId();
  const [sql, setSql] = useState(EXAMPLES[1].sql);
  const [writes, setWrites] = useState(false);
  const now = verdict(sql, writes);
  const { icon: Icon, tone, back, title, text } = SAYS[now];
  return (
    <figure className="docs-figure">
      <div className="docs-figure-bar">
        <div role="group" aria-label="Examples" className="flex flex-wrap gap-1">
          {EXAMPLES.map((e) => <button key={e.label} type="button" aria-pressed={sql === e.sql} onClick={() => setSql(e.sql)} className={cn("h-7 rounded-md px-2.5 text-xs font-medium transition-colors pointer-coarse:h-9", sql === e.sql ? "bg-active text-ink" : "text-ink-2 hover:bg-hover hover:text-ink")}>{e.label}</button>)}
        </div>
        <label htmlFor={`${id}-writes`} className="flex items-center gap-2 whitespace-nowrap text-xs font-medium text-ink max-sm:px-2.5 max-sm:py-1">Allow writes <Switch id={`${id}-writes`} checked={writes} onCheckedChange={setWrites} /></label>
      </div>
      <textarea aria-label="SQL to check" value={sql} onChange={(e) => setSql(e.target.value)} rows={4} spellCheck={false} autoCapitalize="off" autoCorrect="off" maxLength={2000} className="focus-inset block w-full resize-none bg-transparent px-4 py-4 font-mono text-sm leading-6 text-ink sm:px-5" />
      <figcaption role="status" className={cn("border-t border-line transition-colors duration-300", back)}>
        <motion.div key={now} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="flex min-h-18 items-center gap-3.5 px-4 py-3 sm:px-5">
          <Icon className={cn("size-5.5 shrink-0", tone)} aria-hidden />
          <div><p className="text-base font-semibold text-ink">{title}</p><p className="text-sm text-ink-2">{text}</p></div>
        </motion.div>
      </figcaption>
    </figure>
  );
}
