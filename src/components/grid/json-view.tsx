"use client";
import { ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import type { TypeFamily } from "@/shared/metadata";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

const PAGE = 100;

/** Types JSON doesn't have, as MongoDB writes them down. Shown as what they are instead of as an object. */
const WRAPPED: Record<string, (v: string) => string> = {
  $oid: (v) => `ObjectId("${v}")`, $uuid: (v) => `UUID("${v}")`, $date: (v) => v.replace(/T00:00:00\.000Z$/, "").replace(/^(.{10})T(.{8})(\.000)?Z$/, "$1 $2"), $numberDecimal: (v) => v, $numberLong: (v) => v, $numberDouble: (v) => v,
};
function unwrap(value: Json): { text: string; number: boolean } | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const [[key, inner] = [], more] = Object.entries(value);
  if (more || key === undefined || !Object.hasOwn(WRAPPED, key) || typeof inner !== "string") return null;
  return { text: WRAPPED[key](inner), number: key.startsWith("$number") };
}

function Leaf({ value }: { value: Exclude<Json, object> | null }) {
  if (value === null) return <span className="text-ink-3">null</span>;
  if (typeof value === "string") return <span className="break-words text-verdigris">&quot;{value}&quot;</span>;
  return <span className="text-copper">{String(value)}</span>;
}

function Node({ name, value, depth }: { name?: string; value: Json; depth: number }) {
  const [open, setOpen] = useState(depth < 2);
  const [shown, setShown] = useState(PAGE);
  const label = name !== undefined && <span className="text-ink-2">{name}: </span>;
  const wrapped = unwrap(value);
  if (wrapped) return <div className="pl-4">{label}<span className={cn("break-words", wrapped.number ? "text-copper" : "text-ink")}>{wrapped.text}</span></div>;
  if (value === null || typeof value !== "object") return <div className="pl-4">{label}<Leaf value={value} /></div>;
  const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v] as const) : Object.entries(value);
  const [l, r] = Array.isArray(value) ? "[]" : "{}";
  if (!entries.length) return <div className="pl-4">{label}<span className="text-ink-3">{l}{r}</span></div>;
  return (
    <div>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex items-center rounded text-left hover:bg-hover">
        <ChevronRight className={cn("mr-0.5 size-3.5 shrink-0 text-ink-3 transition-transform", open && "rotate-90")} />
        {label}<span className="text-ink-3">&nbsp;{l}{!open && `… ${entries.length} ${entries.length === 1 ? "item" : "items"} ${r}`}</span>
      </button>
      {open && (
        <div className="ml-[7px] border-l border-line pl-2">
          {entries.slice(0, shown).map(([k, v]) => <Node key={k} name={k} value={v} depth={depth + 1} />)}
          {entries.length > shown && <button type="button" onClick={() => setShown((s) => s + PAGE)} className="pl-4 text-ink-2 underline underline-offset-2">Show {Math.min(PAGE, entries.length - shown)} more</button>}
        </div>
      )}
    </div>
  );
}

/** MongoDB's lists are written as JSON. Those of Postgres look like {a,b}, and are shown as they are. */
export const showsAsJson = (family: TypeFamily, value: string | null): value is string => value !== null && (family === "json" || (family === "array" && value.startsWith("[")));

export function JsonView({ text }: { text: string }) {
  const parsed = useMemo(() => {
    try {
      return { ok: true as const, value: JSON.parse(text) as Json };
    } catch {
      return { ok: false as const };
    }
  }, [text]);
  if (!parsed.ok) return <pre className="whitespace-pre-wrap break-words font-mono text-xs">{text}</pre>;
  return <div className="font-mono text-xs leading-5.5"><Node value={parsed.value} depth={0} /></div>;
}
