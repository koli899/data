"use client";
import { PanelLeft, RefreshCw } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import { Mark } from "@/components/brand";
import { useTerms } from "@/components/db/terms";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { errorMessage } from "@/lib/api";
import { useActiveConnection, useMedia } from "@/lib/hooks";
import { useRefreshSnapshot } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { BRAND } from "@/shared/brand";
import { useUi } from "@/stores/ui";
import { isActive, NAV, navLabel, SETTINGS, type NavItem } from "./nav";
import { SchemaTree, treeLabel } from "./schema-tree";

export function NavLink({ item, collapsed, connectionId, onNavigate }: { item: NavItem; collapsed?: boolean; connectionId?: string; onNavigate?: () => void }) {
  const active = isActive(item, usePathname());
  const unavailable = item.needsConnection && !connectionId;
  const Icon = item.icon, label = navLabel(item, useTerms());
  return (
    <Tooltip label={unavailable ? `${label}: add a connection first` : label} side="right" disabled={!collapsed && !unavailable}>
      <Link
        href={item.href(connectionId)}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        className={cn(
          "focus-inset relative flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-ink-2 transition-colors hover:bg-hover hover:text-ink pointer-coarse:h-11",
          active && "font-medium text-ink",
          unavailable && "opacity-50",
        )}
      >
        {active && <motion.span layoutId="nav-active" className="absolute inset-0 rounded-md bg-active" transition={{ type: "spring", stiffness: 600, damping: 46 }} />}
        <Icon className={cn("relative size-4 shrink-0", active ? "text-ink" : "text-ink-3")} strokeWidth={active ? 2.1 : 1.8} />
        <span className={cn("relative truncate transition-opacity duration-150", collapsed && "opacity-0")}>{label}</span>
      </Link>
    </Tooltip>
  );
}

export function Sidebar() {
  const stored = useUi((s) => s.sidebarCollapsed);
  const toggle = useUi((s) => s.toggleSidebar);
  const setNav = useUi((s) => s.setNav);
  const wide = useMedia("(min-width: 1024px)");
  const collapsed = stored || !wide;
  const { connection } = useActiveConnection();
  const browse = `Browse ${useTerms().tables}`;

  return (
    <aside
      className={cn("hidden h-dvh shrink-0 flex-col overflow-hidden border-r border-line bg-canvas transition-[width] duration-250 ease-out md:flex", collapsed ? "w-[52px]" : "w-[52px] lg:w-60")}
    >
      <div className="flex h-12 shrink-0 items-center justify-between px-2.5">
        <Link href={connection ? `/db/${connection.id}/overview` : "/connections"} aria-label={BRAND.name} className="flex items-center gap-2 rounded-md px-1.5 py-1 text-base font-semibold tracking-tight">
          <Mark className="shrink-0" />
          <span className={cn("transition-opacity duration-150", collapsed && "opacity-0")}>{BRAND.name}</span>
        </Link>
        {!collapsed && (
          <Tooltip label="Collapse sidebar" keys={["mod", "B"]}>
            <Button variant="ghost" size="icon-sm" onClick={toggle} aria-label="Collapse sidebar"><PanelLeft /></Button>
          </Tooltip>
        )}
      </div>
      <nav aria-label="Main" className="flex shrink-0 flex-col gap-3 px-2 pt-1">
        {NAV.map((group, i) => (
          <div key={i} className="flex flex-col gap-px">
            {group.map((item) => <NavLink key={item.id} item={item} collapsed={collapsed} connectionId={connection?.id} />)}
          </div>
        ))}
      </nav>
      {connection && !collapsed ? <TreeSection connectionId={connection.id} /> : <div className="flex-1" />}
      <div className="flex shrink-0 flex-col gap-px border-t border-line p-2">
        {collapsed && (
          <Tooltip label={wide ? "Expand sidebar" : browse} keys={wide ? ["mod", "B"] : undefined} side="right">
            <Button variant="ghost" className="w-full justify-start px-2" onClick={() => (wide ? toggle() : setNav(true))} aria-label={wide ? "Expand sidebar" : browse}>
              <PanelLeft className="text-ink-3" />
            </Button>
          </Tooltip>
        )}
        <NavLink item={SETTINGS} collapsed={collapsed} connectionId={connection?.id} />
      </div>
    </aside>
  );
}

function TreeSection({ connectionId }: { connectionId: string }) {
  const refresh = useRefreshSnapshot(connectionId);
  const words = useTerms(), tree = treeLabel(words);
  return (
    <section aria-label={tree} className="mt-3 flex min-h-0 flex-1 flex-col border-t border-line pt-2">
      <div className="flex items-center justify-between pb-1 pl-4 pr-2">
        <h2 className="text-xs font-medium text-ink-3">{tree}</h2>
        <Tooltip label="Refresh schema">
          <Button
            variant="ghost" size="icon-sm" className="size-6" aria-label="Refresh schema" disabled={refresh.isPending}
            onClick={() => refresh.mutate(undefined, { onSuccess: (s) => toast.success(`Schema refreshed: ${s.tables.length} ${words.tables} and views`), onError: (e) => toast.error(errorMessage(e)) })}
          >
            <RefreshCw className={cn(refresh.isPending && "animate-spin")} />
          </Button>
        </Tooltip>
      </div>
      <SchemaTree connectionId={connectionId} />
    </section>
  );
}
