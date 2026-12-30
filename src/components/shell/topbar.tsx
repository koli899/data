"use client";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, Check, ChevronsUpDown, LogOut, Menu as MenuIcon, Plus, RefreshCw, Search, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { EngineChip } from "@/components/db/glyphs";
import { StatusDot, useConnectionState } from "@/components/db/status";
import { ThemeMenu } from "@/components/theme";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, Popover, PopoverContent, PopoverTrigger } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";
import { api, errorMessage } from "@/lib/api";
import { useActiveConnection } from "@/lib/hooks";
import { useReconnect, useSnapshot } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { hasSettings, isFile, placeOf, stateLabel, type ConnectionDto } from "@/shared/connection";
import { engineInfo } from "@/shared/engines";
import { formatRelative } from "@/shared/format";
import { useUi } from "@/stores/ui";

export type ShellUser = { id: string; name: string; email: string };

export function Topbar({ user }: { user: ShellUser }) {
  const { connection, connections } = useActiveConnection();
  const setPalette = useUi((s) => s.setPalette);
  const setNav = useUi((s) => s.setNav);
  return (
    <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-line bg-canvas px-2 md:px-3">
      <Button variant="ghost" size="icon" className="md:hidden" aria-label="Open navigation" onClick={() => setNav(true)}><MenuIcon /></Button>
      <ConnectionSwitcher connection={connection} connections={connections} />
      {connection && <StatusPill connection={connection} />}
      <div className="flex-1" />
      <button
        type="button"
        onClick={() => setPalette(true)}
        className="hidden h-8 w-56 items-center gap-2 rounded-md border border-line bg-panel px-2.5 text-sm text-ink-3 transition-colors hover:border-line-strong hover:text-ink-2 lg:flex"
      >
        <Search className="size-3.5" />
        <span className="flex-1 text-left">Search or jump to…</span>
        <Kbd keys={["mod", "K"]} />
      </button>
      <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Search" onClick={() => setPalette(true)}><Search /></Button>
      <div className="hidden sm:block"><ThemeMenu /></div>
      <Notifications />
      <ProfileMenu user={user} />
    </header>
  );
}

function ConnectionSwitcher({ connection, connections }: { connection?: ConnectionDto; connections: ConnectionDto[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const { data: snapshot } = useSnapshot(connection?.id);
  if (!connections.length) return <Button asChild variant="ghost"><Link href="/connections"><Plus /> Add a connection</Link></Button>;
  const open = (id: string) => router.push(/^\/db\/[^/]+/.test(pathname) ? pathname.replace(/^\/db\/[^/]+/, `/db/${id}`) : `/db/${id}/overview`);
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="ghost" className="min-w-0 shrink justify-start gap-2 px-1.5 text-ink" aria-label={`Database: ${connection?.name ?? "none"}. Switch`}>
          {connection && <EngineChip engine={connection.engine} color={connection.color} />}
          <span className="max-w-40 truncate sm:max-w-56">{connection?.name ?? "Choose a database"}</span>
          {connection && <span className="hidden whitespace-nowrap text-xs font-normal text-ink-3 xl:inline">{engineInfo(connection.engine).label} {snapshot?.version}</span>}
          <ChevronsUpDown className="!size-3.5 text-ink-3" />
        </Button>
      </MenuTrigger>
      <MenuContent align="start" className="w-72">
        <MenuLabel>Connections</MenuLabel>
        {connections.map((c) => (
          <MenuItem key={c.id} onSelect={() => open(c.id)}>
            <EngineChip engine={c.engine} color={c.color} />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{c.name}</span>
              <span className="block truncate text-xs text-ink-3">{c.isSample ? "Built-in sample data" : c.local === "copy" || c.local === "structure" || isFile(c.engine) ? c.database : `${c.host}/${c.database}`}</span>
            </span>
            {c.id === connection?.id && <Check className="!text-ink" />}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem onSelect={() => router.push("/connections?new=1")}><Plus /> New connection</MenuItem>
      </MenuContent>
    </Menu>
  );
}

function StatusPill({ connection }: { connection: ConnectionDto }) {
  const { state, message, latencyMs } = useConnectionState(connection.id);
  const reconnect = useReconnect();
  const shown = reconnect.isPending ? "connecting" : state;
  const label = stateLabel(shown, connection);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className="flex h-7 items-center justify-center gap-1.5 rounded-md px-2 text-xs text-ink-2 hover:bg-hover pointer-coarse:h-10 pointer-coarse:min-w-10" aria-label={`Connection status: ${label}`}>
          <StatusDot state={shown} />
          <span className="hidden md:inline">{label}</span>
          {state === "connected" && latencyMs !== null && <span className="tnum hidden text-ink-3 lg:inline">{latencyMs} ms</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start">
        <p className="flex items-center gap-2 font-medium"><StatusDot state={shown} /> {label}</p>
        <p className="mt-1 text-xs text-ink-2">{state === "connected" ? (connection.isSample ? "Built-in sample data, running inside the app." : placeOf(connection)) : message}</p>
        <p className="mt-1 text-xs text-ink-2">{connection.allowWrites ? "Writes are allowed after confirmation." : "Read-only."}</p>
        {(connection.isSample || hasSettings(connection)) && <Button size="sm" className="mt-3 w-full" loading={reconnect.isPending}
          onClick={() => reconnect.mutate(connection.id, { onSuccess: (r) => (r.state === "connected" ? toast.success("Connected") : toast.error(r.message)), onError: (e) => toast.error(errorMessage(e)) })}>
          {!reconnect.isPending && <RefreshCw />} Reconnect
        </Button>}
      </PopoverContent>
    </Popover>
  );
}

const TONES = { ok: "bg-ok", warn: "bg-warn", danger: "bg-danger", neutral: "bg-ink-3" } as const;

function Notifications() {
  const notices = useUi((s) => s.notices);
  const markRead = useUi((s) => s.markRead);
  const clear = useUi((s) => s.clearNotices);
  const unread = notices.filter((n) => !n.read).length;
  return (
    <Popover onOpenChange={(open) => !open && unread && markRead()}>
      <Tooltip label="Notifications">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" className="relative" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>
            <Bell />
            {unread > 0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-copper ring-2 ring-canvas" />}
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex h-10 items-center justify-between border-b border-line pl-3 pr-1.5">
          <h2 className="text-sm font-medium">Notifications</h2>
          {notices.length > 0 && <Button variant="ghost" size="sm" onClick={clear}>Clear</Button>}
        </div>
        {notices.length ? (
          <ul className="max-h-80 overflow-y-auto p-1">
            {notices.map((n) => (
              <li key={n.id} className="flex gap-2.5 rounded-md px-2 py-2">
                <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", TONES[n.tone])} />
                <div className="min-w-0">
                  <p className="text-sm">{n.title}</p>
                  {n.body && <p className="line-clamp-3 text-xs text-ink-2">{n.body}</p>}
                  <p className="text-xs text-ink-3">{formatRelative(n.at)}</p>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-6 py-8 text-center text-sm text-ink-2">Nothing yet. Lost connections, schema changes and finished long queries show up here.</p>
        )}
      </PopoverContent>
    </Popover>
  );
}

function ProfileMenu({ user }: { user: ShellUser }) {
  const router = useRouter();
  const client = useQueryClient();
  const initials = user.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  const signOut = async () => {
    try {
      await api("/auth/sign-out", { method: "POST" });
      client.clear();
      router.replace("/sign-in");
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Menu>
      <MenuTrigger asChild>
        <button type="button" aria-label="Your account" className="ml-1 flex size-7 items-center justify-center rounded-full bg-ink text-2xs font-semibold text-canvas pointer-coarse:size-9">{initials}</button>
      </MenuTrigger>
      <MenuContent align="end" className="w-56">
        <div className="px-2 py-1.5">
          <p className="truncate font-medium">{user.name}</p>
          <p className="truncate text-xs text-ink-3">{user.email}</p>
        </div>
        <MenuSeparator />
        <MenuItem onSelect={() => router.push("/settings")}><Settings /> Settings</MenuItem>
        <MenuItem onSelect={signOut}><LogOut /> Sign out</MenuItem>
      </MenuContent>
    </Menu>
  );
}
