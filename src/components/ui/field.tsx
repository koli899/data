"use client";
import { Label as L } from "radix-ui";
import { Eye, EyeOff } from "lucide-react";
import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export const inputClass =
  "h-8 w-full min-w-0 rounded-md border border-line-strong bg-raised px-2.5 text-sm text-ink shadow-lift outline-none transition-[border-color,box-shadow] placeholder:text-ink-3 hover:border-ink-3/60 focus:border-verdigris focus:ring-2 focus:ring-verdigris-soft disabled:opacity-50 aria-[invalid=true]:border-danger aria-[invalid=true]:ring-danger-soft pointer-coarse:h-11";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(inputClass, className)} {...props} />;
}

export function PasswordInput({ className, ...props }: ComponentProps<"input">) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={visible ? "text" : "password"} className={cn("pr-9", className)} spellCheck={false} autoCapitalize="off" />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? "Hide password" : "Show password"}
        aria-pressed={visible}
        className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-md text-ink-3 hover:text-ink"
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(inputClass, "h-auto min-h-20 py-2 leading-5 pointer-coarse:h-auto", className)} {...props} />;
}

export function Label({ className, ...props }: ComponentProps<typeof L.Root>) {
  return <L.Root className={cn("text-xs font-medium text-ink-2", className)} {...props} />;
}

/** Label, control, hint and error with the aria wiring done once. */
export function Field({
  label, hint, error, className, children, aside,
}: {
  label: string; hint?: ReactNode; error?: string; className?: string; aside?: ReactNode;
  children: (props: { id: string; "aria-invalid": boolean; "aria-describedby": string | undefined }) => ReactNode;
}) {
  const id = useId();
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        {aside}
      </div>
      {children({ id, "aria-invalid": Boolean(error), "aria-describedby": describedBy })}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-danger">{error}</p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-xs text-ink-3">{hint}</p>
      ) : null}
    </div>
  );
}
