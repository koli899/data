"use client";
import { ToggleGroup } from "radix-ui";
import { motion } from "motion/react";
import { useId, useState } from "react";
import { Segmented } from "@/components/ui/controls";
import { cn } from "@/lib/utils";
import { URLS } from "./url-examples";

/** A connection URL taken apart. */
export function UrlParts() {
  const id = useId();
  const [kind, setKind] = useState(URLS[0].id);
  const [chosen, setChosen] = useState("Host");
  const { parts, label } = URLS.find((u) => u.id === kind)!;
  const part = parts.find((p) => p.name === chosen) ?? parts[0];
  return (
    <figure className="docs-figure">
      <div className="docs-figure-bar"><span className="max-sm:hidden">Parts of a URL</span><Segmented aria-label="Kind of database" value={kind} onValueChange={setKind} items={URLS.map((u) => ({ value: u.id, label: u.label }))} className="max-sm:w-full" /></div>
      <ToggleGroup.Root type="single" value={part.name} onValueChange={(v) => v && setChosen(v)} aria-label={`Parts of a ${label} URL`} className="flex min-h-28 flex-wrap content-center gap-y-1 px-4 py-6 sm:px-5">
        {parts.map((p) => (
          <ToggleGroup.Item key={p.name} value={p.name} aria-label={`${p.name}: ${p.text}`} className={cn("relative rounded-sm px-[3px] py-1 font-mono text-sm transition-colors duration-150 sm:text-lg", p === part ? "text-canvas" : "text-ink underline decoration-line-strong decoration-dotted underline-offset-[6px] hover:text-verdigris")}>
            {p === part && <motion.span layoutId={`${id}-part`} transition={{ type: "spring", stiffness: 480, damping: 38 }} className="absolute inset-0 rounded-sm bg-verdigris" />}
            <span className="relative">{p.text}</span>
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
      <figcaption aria-live="polite" className="min-h-28 border-t border-line px-4 py-4 sm:min-h-24 sm:px-5">
        <motion.div key={kind + part.name} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}>
          <p className="flex flex-wrap items-baseline justify-between gap-x-4 text-base font-semibold text-ink">{part.name}{part.field && <span className="text-xs font-normal text-ink-2">Fills in <b className="font-medium text-ink">{part.field}</b></span>}</p>
          <p className="mt-1 text-base text-ink-2">{part.about}</p>
        </motion.div>
      </figcaption>
    </figure>
  );
}
