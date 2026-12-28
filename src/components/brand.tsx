import { BRAND } from "@/shared/brand";
import { cn } from "@/lib/utils";

/** Three slipped layers: ink, copper, verdigris. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 18" className={cn("h-4.5 w-5", className)} aria-hidden>
      <path d="M1 1h13l5 4H6z" fill="var(--ink)" />
      <path d="M1 7h9l5 4H6z" fill="var(--copper)" />
      <path d="M1 13h13l5 4H6z" fill="var(--verdigris)" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2 text-base font-semibold tracking-tight", className)}>
      <Mark />
      {BRAND.name}
    </span>
  );
}
