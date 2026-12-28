"use client";
import { AlertDialog as A, Dialog as D } from "radix-ui";
import { X } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

const overlay =
  "fixed inset-0 z-50 bg-overlay duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0";

export const DialogClose = D.Close;

/**
 * Radix returns focus to a dialog's trigger, and dialogs opened from code have none.
 * This remembers what was focused when the dialog opened, before a field inside takes focus.
 * A menu item is gone by the time the dialog closes, so its menu's button stands in for it.
 */
export function useReturnFocus(open: boolean) {
  const from = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const active = document.activeElement as HTMLElement | null;
    const menu = active?.closest("[role=menu]")?.getAttribute("aria-labelledby");
    from.current = (menu && document.getElementById(menu)) || active;
  }, [open]);
  return useCallback((event: Event) => {
    if (!from.current?.isConnected || from.current === document.body) return;
    event.preventDefault();
    from.current.focus({ preventScroll: true });
  }, []);
}

/** Centred on desktop, a bottom sheet on phones. */
export function Dialog({
  open, onOpenChange, title, description, children, className, footer,
}: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: ReactNode;
  children?: ReactNode; className?: string; footer?: ReactNode;
}) {
  const returnFocus = useReturnFocus(open);
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className={overlay} />
        <D.Content
          onCloseAutoFocus={returnFocus}
          {...(description ? {} : { "aria-describedby": undefined })}
          className={cn(
            "fixed z-50 flex max-h-[90dvh] flex-col bg-raised shadow-pop outline-none duration-200 ease-out data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
            "inset-x-0 bottom-0 rounded-t-xl data-[state=closed]:slide-out-to-bottom-8 data-[state=open]:slide-in-from-bottom-8",
            "sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-full sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl sm:data-[state=closed]:slide-out-to-bottom-2 sm:data-[state=open]:slide-in-from-bottom-2",
            className,
          )}
        >
          <div className="flex items-start justify-between gap-4 px-5 pb-3 pt-4.5">
            <div className="min-w-0">
              <D.Title className="text-lg font-semibold tracking-tight">{title}</D.Title>
              {description && <D.Description className="mt-0.5 text-sm text-ink-2">{description}</D.Description>}
            </div>
            <D.Close asChild>
              <Button variant="ghost" size="icon-sm" className="-mr-1.5 -mt-0.5" aria-label="Close"><X /></Button>
            </D.Close>
          </div>
          {children && <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>}
          {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** Side panel on desktop, bottom sheet on phones. */
export function Sheet({
  open, onOpenChange, title, children, className, side = "right", header, modal = true,
}: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; children: ReactNode; className?: string;
  side?: "left" | "right"; header?: ReactNode; modal?: boolean;
}) {
  const returnFocus = useReturnFocus(open);
  return (
    <D.Root open={open} onOpenChange={onOpenChange} modal={modal}>
      <D.Portal>
        {modal && <D.Overlay className={overlay} />}
        <D.Content
          onCloseAutoFocus={returnFocus}
          aria-describedby={undefined}
          className={cn(
            "fixed z-50 flex flex-col bg-panel shadow-pop outline-none duration-250 ease-out data-[state=open]:animate-in data-[state=closed]:animate-out",
            side === "right"
              ? "inset-x-0 bottom-0 max-h-[88dvh] rounded-t-xl data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-[26rem] sm:rounded-none sm:border-l sm:data-[state=closed]:slide-out-to-bottom-0 sm:data-[state=closed]:slide-out-to-right sm:data-[state=open]:slide-in-from-bottom-0 sm:data-[state=open]:slide-in-from-right"
              : "inset-y-0 left-0 w-[min(20rem,86vw)] border-r data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left",
            className,
          )}
        >
          <div className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-4 py-2">
            <D.Title className={cn("min-w-0 truncate text-base font-semibold", header && "sr-only")}>{title}</D.Title>
            {header}
            <D.Close asChild>
              <Button variant="ghost" size="icon-sm" className="-mr-1.5" aria-label="Close"><X /></Button>
            </D.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">{children}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export function Confirm({
  open, onOpenChange, title, description, confirmLabel, onConfirm, danger, loading,
}: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; description: ReactNode;
  confirmLabel: string; onConfirm: () => void; danger?: boolean; loading?: boolean;
}) {
  const returnFocus = useReturnFocus(open);
  return (
    <A.Root open={open} onOpenChange={onOpenChange}>
      <A.Portal>
        <A.Overlay className={overlay} />
        <A.Content onCloseAutoFocus={returnFocus} className="fixed left-1/2 top-1/2 z-50 w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-xl bg-raised p-5 shadow-pop outline-none duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=open]:zoom-in-97">
          <A.Title className="text-lg font-semibold tracking-tight">{title}</A.Title>
          <A.Description asChild><div className="mt-1.5 text-sm text-ink-2">{description}</div></A.Description>
          <div className="mt-5 flex justify-end gap-2">
            <A.Cancel asChild><Button>Cancel</Button></A.Cancel>
            <Button variant={danger ? "danger" : "primary"} loading={loading} onClick={onConfirm}>{confirmLabel}</Button>
          </div>
        </A.Content>
      </A.Portal>
    </A.Root>
  );
}
