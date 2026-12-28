"use client";
import { DropdownMenu as D, Popover as P } from "radix-ui";
import { Check } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const surface =
  "z-[60] rounded-lg bg-raised shadow-pop outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-97 data-[state=open]:zoom-in-97 duration-150";

export const Menu = D.Root;
export const MenuTrigger = D.Trigger;

export function MenuContent({ className, ...props }: ComponentProps<typeof D.Content>) {
  return (
    <D.Portal>
      <D.Content sideOffset={6} collisionPadding={8} className={cn(surface, "min-w-44 max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto p-1", className)} {...props} />
    </D.Portal>
  );
}

const item =
  "relative flex cursor-pointer select-none items-center gap-2 rounded-md px-2 py-1.5 text-sm text-ink outline-none data-[disabled]:pointer-events-none data-[highlighted]:bg-hover data-[disabled]:opacity-45 [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-ink-3 pointer-coarse:py-2.5";

export function MenuItem({ className, danger, ...props }: ComponentProps<typeof D.Item> & { danger?: boolean }) {
  return <D.Item className={cn(item, danger && "text-danger data-[highlighted]:bg-danger-soft [&_svg]:text-danger", className)} {...props} />;
}

export function MenuCheckItem({ className, children, ...props }: ComponentProps<typeof D.CheckboxItem>) {
  return (
    <D.CheckboxItem className={cn(item, "pr-8", className)} onSelect={(e) => e.preventDefault()} {...props}>
      {children}
      <D.ItemIndicator className="absolute right-2"><Check className="!text-ink" /></D.ItemIndicator>
    </D.CheckboxItem>
  );
}

export function MenuLabel({ className, ...props }: ComponentProps<typeof D.Label>) {
  return <D.Label className={cn("px-2 pb-1 pt-1.5 text-2xs font-medium text-ink-3", className)} {...props} />;
}

export function MenuSeparator() {
  return <D.Separator className="-mx-1 my-1 h-px bg-line" />;
}

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverClose = P.Close;
export function PopoverContent({ className, ...props }: ComponentProps<typeof P.Content>) {
  return (
    <P.Portal>
      <P.Content sideOffset={6} collisionPadding={8} className={cn(surface, "w-72 p-3", className)} {...props} />
    </P.Portal>
  );
}
