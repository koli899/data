"use client";
import { Menu as MenuIcon } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { docHref, GROUPS } from "./pages";

/** Every page, by group. The bar beside the current one slides to the next. */
export function DocsNav({ onGo, className }: { onGo?: () => void; className?: string }) {
  const id = useId();
  const current = useParams<{ slug?: string }>().slug;
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    // Moves only the list. scrollIntoView would also make the next press of Tab start here, past the links before it.
    const list = root.current?.parentElement, link = list?.querySelector("[aria-current=page]");
    if (!list || !link) return;
    const box = list.getBoundingClientRect(), at = link.getBoundingClientRect();
    if (at.top < box.top || at.bottom > box.bottom) list.scrollTop += at.top - box.top - box.height / 2;
  }, [current]);
  return (
    <nav ref={root} aria-label="Documentation" className={cn("space-y-7", className)}>
      {GROUPS.map((g) => (
        <div key={g.id}>
          <h2 className="mb-1.5 flex items-center gap-2 px-3 text-sm font-semibold"><span aria-hidden className="h-2.5 w-3 -skew-x-[24deg] rounded-[2px]" style={{ background: g.color }} />{g.title}</h2>
          <ul>
            {g.pages.map((p) => {
              const here = p.slug === current;
              return (
                <li key={p.slug}>
                  <Link href={docHref(p.slug)} onClick={onGo} aria-current={here ? "page" : undefined} className={cn("relative flex min-h-8 items-center rounded-md px-3 py-1 text-base transition-colors pointer-coarse:min-h-10", here ? "font-medium text-ink" : "text-ink-2 hover:bg-hover hover:text-ink")}>
                    {here && <motion.span layoutId={`${id}-here`} transition={{ type: "spring", stiffness: 520, damping: 42 }} className="absolute inset-0 rounded-md bg-active" />}
                    <span className="relative">{p.title}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function DocsMenu() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="icon" aria-label="Pages of the documentation" onClick={() => setOpen(true)} className="-ml-2 lg:hidden"><MenuIcon /></Button>
      <Sheet open={open} onOpenChange={setOpen} title="Documentation" side="left"><DocsNav onGo={() => setOpen(false)} className="px-3 py-5" /></Sheet>
    </>
  );
}
