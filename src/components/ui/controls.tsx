"use client";
import { Checkbox as C, Switch as W, Tabs as TB, ToggleGroup as TG } from "radix-ui";
import { Check, Minus } from "lucide-react";
import { motion } from "motion/react";
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Checkbox({
  checked, onCheckedChange, label, className,
}: {
  checked: boolean | "indeterminate"; onCheckedChange: (checked: boolean) => void; label: string; className?: string;
}) {
  return (
    <C.Root
      checked={checked}
      onCheckedChange={(v) => onCheckedChange(v === true)}
      aria-label={label}
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-line-strong bg-raised text-canvas transition-colors hover:border-ink-3 data-[state=checked]:border-ink data-[state=indeterminate]:border-ink data-[state=checked]:bg-ink data-[state=indeterminate]:bg-ink",
        className,
      )}
    >
      <C.Indicator>{checked === "indeterminate" ? <Minus className="size-3" strokeWidth={3} /> : <Check className="size-3" strokeWidth={3} />}</C.Indicator>
    </C.Root>
  );
}

export function Switch({
  checked, onCheckedChange, id, disabled, "aria-label": ariaLabel,
}: {
  checked: boolean; onCheckedChange: (checked: boolean) => void; id?: string; disabled?: boolean; "aria-label"?: string;
}) {
  return (
    <W.Root
      id={id}
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={ariaLabel}
      className="relative h-4.5 w-8 shrink-0 rounded-full bg-line-strong transition-colors duration-200 data-[state=checked]:bg-verdigris disabled:opacity-45"
    >
      <W.Thumb className="block size-3.5 translate-x-0.5 rounded-full bg-white shadow-sm transition-transform duration-200 ease-out data-[state=checked]:translate-x-4" />
    </W.Root>
  );
}

export type TabItem = { value: string; label: ReactNode; count?: number };

/** Underlined tabs whose indicator slides between items. */
export function Tabs({
  value, onValueChange, items, className, "aria-label": ariaLabel,
}: {
  value: string; onValueChange: (value: string) => void; items: TabItem[]; className?: string; "aria-label": string;
}) {
  const id = useId();
  return (
    <TB.Root value={value} onValueChange={onValueChange} className={className}>
      <TB.List aria-label={ariaLabel} className="scrollbar-none flex gap-1 overflow-x-auto">
        {items.map((item) => (
          <TB.Trigger
            key={item.value}
            value={item.value}
            className="focus-inset relative flex h-9 shrink-0 items-center gap-1.5 px-2 text-sm font-medium text-ink-3 transition-colors hover:text-ink data-[state=active]:text-ink pointer-coarse:h-11"
          >
            {item.label}
            {item.count !== undefined && <span className="tnum text-xs font-normal text-ink-3">{item.count}</span>}
            {item.value === value && (
              <motion.span layoutId={`${id}-tab`} className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-ink" transition={{ type: "spring", stiffness: 520, damping: 42 }} />
            )}
          </TB.Trigger>
        ))}
      </TB.List>
    </TB.Root>
  );
}

export function Segmented<T extends string>({
  value, onValueChange, items, className, "aria-label": ariaLabel, size = "md",
}: {
  value: T; onValueChange: (value: T) => void; items: { value: T; label: ReactNode; title?: string }[];
  className?: string; "aria-label": string; size?: "sm" | "md";
}) {
  const id = useId();
  return (
    <TG.Root
      type="single"
      value={value}
      onValueChange={(v) => v && onValueChange(v as T)}
      aria-label={ariaLabel}
      className={cn("inline-flex rounded-md bg-active p-0.5", className)}
    >
      {items.map((item) => (
        <TG.Item
          key={item.value}
          value={item.value}
          aria-label={item.title}
          title={item.title}
          className={cn(
            "relative flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[5px] font-medium text-ink-2 transition-colors hover:text-ink data-[state=on]:text-ink [&_svg]:size-3.5",
            size === "sm" ? "h-6 px-2 text-xs pointer-coarse:h-9" : "h-7 px-2.5 text-xs pointer-coarse:h-9",
          )}
        >
          {item.value === value && (
            <motion.span layoutId={`${id}-seg`} className="absolute inset-0 rounded-[5px] bg-raised shadow-lift" transition={{ type: "spring", stiffness: 520, damping: 42 }} />
          )}
          <span className="relative flex items-center gap-1.5">{item.label}</span>
        </TG.Item>
      ))}
    </TG.Root>
  );
}
