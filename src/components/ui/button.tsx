import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "relative inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-[background-color,color,border-color,box-shadow,transform] duration-150 ease-out active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-ink text-canvas hover:bg-ink/88 shadow-lift",
        secondary: "border border-line-strong bg-raised text-ink shadow-lift hover:bg-hover",
        ghost: "text-ink-2 hover:bg-hover hover:text-ink",
        accent: "bg-verdigris text-canvas hover:brightness-110 shadow-lift",
        danger: "bg-danger text-canvas hover:brightness-110 shadow-lift",
        "danger-ghost": "text-danger hover:bg-danger-soft",
      },
      size: {
        sm: "h-7 px-2.5 text-xs [&_svg]:size-3.5 pointer-coarse:h-9",
        md: "h-8 px-3 text-sm [&_svg]:size-4 pointer-coarse:h-10",
        lg: "h-10 px-4 text-base [&_svg]:size-4 pointer-coarse:h-11",
        icon: "size-8 [&_svg]:size-4 pointer-coarse:size-10",
        "icon-sm": "size-7 [&_svg]:size-3.5 pointer-coarse:size-9",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export type ButtonProps = ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean; loading?: boolean };

export function Button({ className, variant, size, asChild, loading, disabled, children, ...props }: ButtonProps) {
  if (asChild) {
    return (
      <Slot.Root className={cn(buttonVariants({ variant, size }), className)} {...props}>
        {children}
      </Slot.Root>
    );
  }
  return (
    <button
      type="button"
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <Loader2 className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}
