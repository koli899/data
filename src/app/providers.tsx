"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { useLayoutEffect, useState, type ReactNode } from "react";
import { Toaster } from "sonner";
import { applyTheme, useResolvedTheme } from "@/components/theme";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api";

export function Providers({ children }: { children: ReactNode }) {
  const theme = useResolvedTheme();
  // Normally the script in the layout has done this already. A "not found" page is drawn in the browser, where that script doesn't run.
  useLayoutEffect(applyTheme, []);
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            // Retry only what might be transient. A wrong password won't fix itself.
            retry: (count, error) => count < 1 && error instanceof ApiError && error.code === "network",
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="user">
        <TooltipProvider delayDuration={350} skipDelayDuration={150}>
          {children}
          <Toaster
            theme={theme}
            position="bottom-right"
            offset={16}
            mobileOffset={{ bottom: "calc(4.5rem + env(safe-area-inset-bottom))" }}
            toastOptions={{ classNames: { toast: "!rounded-lg !border-0 !bg-raised !text-ink !shadow-pop !font-sans !text-sm", description: "!text-ink-2" } }}
          />
        </TooltipProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}
