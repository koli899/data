"use client";
import { useSyncExternalStore } from "react";
import { cn, isMac } from "@/lib/utils";

const noop = () => () => {};

/** Renders "mod" as ⌘ on Apple devices and Ctrl elsewhere. */
export function Kbd({ keys, inverted, className }: { keys: string[]; inverted?: boolean; className?: string }) {
  const mac = useSyncExternalStore(noop, isMac, () => false);
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)}>
      {keys.map((key) => (
        <kbd
          key={key}
          className={cn(
            "inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-sm px-1 font-sans text-2xs leading-none",
            inverted ? "bg-canvas/20 text-canvas" : "border border-line bg-sunken text-ink-2",
          )}
        >
          {key === "mod" ? (mac ? "⌘" : "Ctrl") : key}
        </kbd>
      ))}
    </span>
  );
}
