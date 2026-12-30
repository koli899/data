"use client";
import { useQueryClient } from "@tanstack/react-query";
import { Ellipsis } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useStatusNotices } from "@/components/db/status";
import { TermsContext, useTerms } from "@/components/db/terms";
import { ThemeMenu } from "@/components/theme";
import { Wordmark } from "@/components/brand";
import { Sheet } from "@/components/ui/dialog";
import { useActiveConnection } from "@/lib/hooks";
import { useLocal } from "@/lib/local/store";
import { keys } from "@/lib/queries";
import { cn } from "@/lib/utils";
import type { ConnectionDto } from "@/shared/connection";
import { termsFor } from "@/shared/terms";
import { useUi } from "@/stores/ui";
import { CommandPalette } from "./command-palette";
import { isActive, NAV, navLabel, PHONE_TABS, SETTINGS } from "./nav";
import { SchemaTree, treeLabel } from "./schema-tree";
import { NavLink, Sidebar } from "./sidebar";
import { Topbar, type ShellUser } from "./topbar";

export function AppShell({ user, connections, children }: { user: ShellUser; connections: ConnectionDto[]; children: ReactNode }) {
  const client = useQueryClient();
  // Seed the cache during the first render so navigation is right from the first frame.
  useState(() => client.setQueryData(keys.connections, connections));
  const { connection, inWorkspace } = useActiveConnection();
  const setConnection = useUi((s) => s.setConnection);
  useStatusNotices(connection?.id, connection?.name);

  useEffect(() => void useUi.persist.rehydrate(), []);
  useEffect(() => {
    const load = async () => { await useLocal.persist.rehydrate(); useLocal.getState().begin(user.id); };
    void load();
    // Another tab added or removed a database.
    const onStorage = (e: StorageEvent) => { if (e.key === useLocal.persist.getOptions().name) void load(); };
    addEventListener("storage", onStorage);
    return () => removeEventListener("storage", onStorage);
  }, [user.id]);
  useEffect(() => {
    if (inWorkspace && connection) setConnection(connection.id);
  }, [inWorkspace, connection, setConnection]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      const ui = useUi.getState();
      if (e.key.toLowerCase() === "k") { e.preventDefault(); ui.setPalette(!ui.paletteOpen); }
      if (e.key.toLowerCase() === "b") { e.preventDefault(); ui.toggleSidebar(); }
    };
    // Capture phase: Monaco would otherwise swallow the shortcut.
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <TermsContext.Provider value={termsFor(connection?.engine)}>
      <div className="flex h-dvh overflow-hidden">
        <a href="#main" className="sr-only z-[80] rounded-md bg-ink px-3 py-2 text-canvas focus:not-sr-only focus:absolute focus:left-2 focus:top-2">Skip to content</a>
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar user={user} />
          <main id="main" className="relative min-h-0 flex-1 overflow-hidden bg-panel">{children}</main>
          <PhoneTabs connectionId={connection?.id} />
        </div>
        <NavSheet connectionId={connection?.id} />
        <CommandPalette />
      </div>
    </TermsContext.Provider>
  );
}

function PhoneTabs({ connectionId }: { connectionId?: string }) {
  const pathname = usePathname();
  const setNav = useUi((s) => s.setNav);
  const words = useTerms();
  const tab = "flex h-14 flex-1 flex-col items-center justify-center gap-1 text-2xs text-ink-3";
  return (
    <nav aria-label="Main" className="flex shrink-0 border-t border-line bg-canvas pb-[env(safe-area-inset-bottom)] md:hidden">
      {PHONE_TABS.map((item) => {
        const active = isActive(item, pathname);
        return (
          <Link key={item.id} href={item.href(connectionId)} aria-current={active ? "page" : undefined} className={cn(tab, "focus-inset", active && "font-medium text-ink", !connectionId && "opacity-50")}>
            <item.icon className="size-5" strokeWidth={active ? 2 : 1.7} />
            {navLabel(item, words, true)}
          </Link>
        );
      })}
      <button type="button" onClick={() => setNav(true)} className={cn(tab, "focus-inset")}><Ellipsis className="size-5" strokeWidth={1.7} /> More</button>
    </nav>
  );
}

/** Full navigation for phones and tablets, including the schema tree. */
function NavSheet({ connectionId }: { connectionId?: string }) {
  const open = useUi((s) => s.navOpen);
  const setNav = useUi((s) => s.setNav);
  const close = () => setNav(false);
  const tree = treeLabel(useTerms());
  return (
    <Sheet open={open} onOpenChange={setNav} title="Navigation" side="left" header={<><Wordmark className="flex-1" /><ThemeMenu /></>}>
      <div className="flex h-full flex-col">
        <nav aria-label="All pages" className="flex shrink-0 flex-col gap-3 p-2">
          {[...NAV, [SETTINGS]].map((group, i) => (
            <div key={i} className="flex flex-col">{group.map((item) => <NavLink key={item.id} item={item} connectionId={connectionId} onNavigate={close} />)}</div>
          ))}
        </nav>
        {connectionId && (
          <section aria-label={tree} className="flex min-h-64 flex-1 flex-col border-t border-line pt-2">
            <h2 className="px-4 pb-1.5 text-xs font-medium text-ink-3">{tree}</h2>
            <SchemaTree connectionId={connectionId} onNavigate={close} rowHeight={40} />
          </section>
        )}
      </div>
    </Sheet>
  );
}
