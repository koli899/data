"use client";
import { Tooltip as T } from "radix-ui";
import type { ReactNode } from "react";
import { Kbd } from "./kbd";

export const TooltipProvider = T.Provider;

export function Tooltip({
  label, keys, side = "bottom", children, disabled,
}: {
  label: ReactNode; keys?: string[]; side?: "top" | "bottom" | "left" | "right"; children: ReactNode; disabled?: boolean;
}) {
  if (disabled) return children;
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className="z-[70] flex max-w-72 items-center gap-2 rounded-md bg-ink px-2 py-1 text-xs text-canvas shadow-pop data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95"
        >
          {label}
          {keys && <Kbd keys={keys} inverted />}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
