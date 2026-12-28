"use client";
import { Select as S } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type SelectOption = { value: string; label: ReactNode; hint?: string; disabled?: boolean; group?: string };

export function Select({
  value, onValueChange, options, placeholder, className, size = "md", id, "aria-label": ariaLabel, disabled,
}: {
  value: string | undefined; onValueChange: (value: string) => void; options: SelectOption[]; placeholder?: string;
  className?: string; size?: "sm" | "md"; id?: string; "aria-label"?: string; disabled?: boolean;
}) {
  const groups = [...new Set(options.map((o) => o.group))];
  return (
    <S.Root value={value ?? ""} onValueChange={onValueChange} disabled={disabled}>
      <S.Trigger
        id={id}
        aria-label={ariaLabel}
        className={cn(
          "inline-flex w-full min-w-0 items-center justify-between gap-2 rounded-md border border-line-strong bg-raised text-left text-ink shadow-lift transition-colors hover:border-ink-3/60 disabled:opacity-50 data-[placeholder]:text-ink-3",
          size === "sm" ? "h-7 px-2 text-xs pointer-coarse:h-9" : "h-8 px-2.5 text-sm pointer-coarse:h-11",
          className,
        )}
      >
        <span className="truncate"><S.Value placeholder={placeholder} /></span>
        <S.Icon><ChevronDown className="size-3.5 text-ink-3" /></S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content
          position="popper"
          sideOffset={4}
          collisionPadding={8}
          className="z-[60] max-h-[min(22rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-lg bg-raised shadow-pop data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-97"
        >
          <S.Viewport className="p-1">
            {groups.map((group) => (
              <S.Group key={group ?? "_"}>
                {group && <S.Label className="px-2 pb-1 pt-2 text-2xs font-medium text-ink-3">{group}</S.Label>}
                {options.filter((o) => o.group === group).map((option) => (
                  <S.Item
                    key={option.value}
                    value={option.value}
                    disabled={option.disabled}
                    className="relative flex cursor-pointer select-none items-center gap-2 rounded-md py-1.5 pl-2 pr-7 text-sm outline-none data-[disabled]:pointer-events-none data-[highlighted]:bg-hover data-[disabled]:opacity-45 pointer-coarse:py-2.5"
                  >
                    <S.ItemText>{option.label}</S.ItemText>
                    {option.hint && <span className="ml-auto text-xs text-ink-3">{option.hint}</span>}
                    <S.ItemIndicator className="absolute right-2"><Check className="size-3.5" /></S.ItemIndicator>
                  </S.Item>
                ))}
              </S.Group>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}
