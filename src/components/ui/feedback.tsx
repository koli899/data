"use client";
import { Check, Copy, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";
import { Button, type ButtonProps } from "./button";

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn("rounded-md bg-[linear-gradient(90deg,var(--hover)_25%,var(--active)_50%,var(--hover)_75%)] bg-[length:200%_100%] animate-[shimmer_1.8s_linear_infinite]", className)}
    />
  );
}

export function Badge({
  children, tone = "neutral", className,
}: {
  children: ReactNode; tone?: "neutral" | "copper" | "verdigris" | "danger" | "warn" | "ok"; className?: string;
}) {
  const tones = {
    neutral: "bg-active text-ink-2",
    copper: "bg-copper-soft text-copper",
    verdigris: "bg-verdigris-soft text-verdigris",
    danger: "bg-danger-soft text-danger",
    warn: "bg-warn-soft text-warn",
    ok: "bg-ok-soft text-ok",
  };
  return (
    <span className={cn("inline-flex h-5 shrink-0 items-center gap-1 whitespace-nowrap rounded-sm px-1.5 text-2xs font-medium [&_svg]:size-3", tones[tone], className)}>
      {children}
    </span>
  );
}

export function EmptyState({
  icon, title, children, action, className,
}: {
  icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode; className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-14 text-center", className)}>
      {icon && <div className="mb-4 text-ink-3 [&_svg]:size-6 [&_svg]:stroke-[1.5]">{icon}</div>}
      <h2 className="text-base font-semibold">{title}</h2>
      {children && <div className="mt-1 max-w-sm text-balance text-sm text-ink-2">{children}</div>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title, children, onRetry, retrying, action, className,
}: {
  title: string; children?: ReactNode; onRetry?: () => void; retrying?: boolean; action?: ReactNode; className?: string;
}) {
  return (
    <div role="alert">
      <EmptyState
        icon={<TriangleAlert className="text-danger" />}
        title={title}
        className={className}
        action={(onRetry || action) && <>{onRetry && <Button variant="primary" loading={retrying} onClick={onRetry}>Try again</Button>}{action}</>}
      >
        {children}
      </EmptyState>
    </div>
  );
}

export function useCopy() {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async (text: string) => {
    try {
      await copyText(text);
    } catch {
      return false; // Clipboard access can be denied; never claim a copy that failed.
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1400);
    return true;
  };
  return { copied, copy };
}

export function CopyButton({ value, label = "Copy", showLabel, ...props }: { value: string | (() => string); label?: string; showLabel?: boolean } & Omit<ButtonProps, "value">) {
  const { copied, copy } = useCopy();
  return (
    <Button
      variant="ghost"
      size={showLabel ? "sm" : "icon-sm"}
      aria-label={copied ? "Copied" : label}
      title={label}
      onClick={() => copy(typeof value === "function" ? value() : value)}
      {...props}
    >
      {copied ? <Check className="text-ok" /> : <Copy />}
      {showLabel && (copied ? "Copied" : label)}
    </Button>
  );
}
