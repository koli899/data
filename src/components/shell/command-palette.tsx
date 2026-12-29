"use client";
import { Command } from "cmdk";
import { Dialog as D } from "radix-ui";
import { Cable, CornerDownLeft, Monitor, Moon, Plus, RefreshCw, Search, SquareTerminal, Sun, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useDeferredValue, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { KindGlyph, TypeGlyph } from "@/components/db/glyphs";
import { useTerms } from "@/components/db/terms";
import { setTheme } from "@/components/theme";
import { useReturnFocus } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { tableHref, useActiveConnection } from "@/lib/hooks";
import { useRefreshSnapshot, useSnapshot } from "@/lib/queries";
import { rankMatches } from "@/lib/search";
import { typeName } from "@/shared/format";
import { capital } from "@/shared/terms";
import { useUi } from "@/stores/ui";
import { ALL_NAV, navLabel } from "./nav";

type Entry = { id: string; group: string; label: string; hint?: string; keywords?: string; icon: ReactNode; run: () => void };

const glyph = (Icon: LucideIcon) => <Icon className="size-4 text-ink-3" />;

export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen);
  const setOpen = useUi((s) => s.setPalette);
  const returnFocus = useReturnFocus(open);
  return (
    <D.Root open={open} onOpenChange={setOpen}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-[60] bg-overlay duration-150 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <D.Content
          onCloseAutoFocus={returnFocus}
          aria-describedby={undefined}
          className="fixed inset-x-3 top-3 z-[60] overflow-hidden rounded-xl bg-raised shadow-pop outline-none duration-150 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-98 data-[state=open]:zoom-in-98 sm:inset-x-auto sm:left-1/2 sm:top-[14vh] sm:w-[38rem] sm:-translate-x-1/2"
        >
          <D.Title className="sr-only">Search and commands</D.Title>
          {open && <PaletteBody close={() => setOpen(false)} />}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

function PaletteBody({ close }: { close: () => void }) {
  const router = useRouter();
  const { connection, connections } = useActiveConnection();
  const { data: snapshot } = useSnapshot(connection?.id);
  const refresh = useRefreshSnapshot(connection?.id ?? "");
  const recents = useUi((s) => (connection ? s.recentTables[connection.id] : undefined));
  const [value, setValue] = useState("");
  const [active, setActive] = useState("");
  const query = useDeferredValue(value.trim());
  const words = useTerms(), tables = capital(words.tables), columns = capital(words.columns);

  const { base, objects } = useMemo(() => {
    const go = (href: string) => () => router.push(href);
    const id = connection?.id;
    const base: Entry[] = [
      ...ALL_NAV.filter((n) => id || !n.needsConnection).map((n) => ({ id: `nav:${n.id}`, group: "Go to", label: navLabel(n, words), keywords: n.label, icon: glyph(n.icon), run: go(n.href(id)) })),
      { id: "new", group: "Actions", label: "New connection", keywords: "add database connect", icon: glyph(Plus), run: go("/connections?new=1") },
      ...(id
        ? [
            { id: "query", group: "Actions", label: "New query", keywords: "sql run", icon: glyph(SquareTerminal), run: go(`/db/${id}/sql?new=1`) },
            { id: "refresh", group: "Actions", label: "Refresh schema", keywords: "reload introspect", icon: glyph(RefreshCw), run: () => toast.promise(refresh.mutateAsync(), { loading: "Reading the schema…", success: "Schema refreshed", error: (e) => e.message }) },
          ]
        : []),
      { id: "light", group: "Actions", label: "Use light theme", icon: glyph(Sun), run: () => setTheme("light") },
      { id: "dark", group: "Actions", label: "Use dark theme", icon: glyph(Moon), run: () => setTheme("dark") },
      { id: "system", group: "Actions", label: "Match system theme", icon: glyph(Monitor), run: () => setTheme("system") },
      ...connections.filter((c) => c.id !== id).map((c) => ({ id: `c:${c.id}`, group: "Switch database", label: c.name, hint: c.isSample ? "Sample data" : c.host || c.database, icon: glyph(Cable), run: go(`/db/${c.id}/overview`) })),
    ];
    const objects: Entry[] = !snapshot || !id ? [] : [
      ...snapshot.tables.map((t) => ({ id: `t:${t.id}`, group: tables, label: t.name, hint: t.schema, icon: <KindGlyph kind={t.kind} className="size-4" />, run: go(tableHref(id, t.id)) })),
      ...snapshot.tables.flatMap((t) => t.columns.map((c) => ({ id: `f:${t.id}:${c.name}`, group: columns, label: c.name, hint: `${t.id} · ${typeName(c.type)}`, icon: <TypeGlyph family={c.family} className="size-4" />, run: go(tableHref(id, t.id, { tab: "structure" })) }))),
    ];
    return { base, objects };
  }, [connection, connections, snapshot, refresh, router, words, tables, columns]);

  const search = useCallback((query: string): Entry[] => {
    if (!query) {
      const recent = (recents ?? []).flatMap((id) => objects.find((o) => o.id === `t:${id}`) ?? []).slice(0, 5).map((e) => ({ ...e, group: "Recent" }));
      return [...recent, ...base];
    }
    const take = (group: string, n: number) => rankMatches(objects.filter((o) => o.group === group), query, (e) => e.label, (e) => e.hint).slice(0, n);
    return [...take(tables, 8), ...rankMatches(base, query, (e) => e.label, (e) => e.keywords).slice(0, 6), ...take(columns, 12)];
  }, [base, objects, recents, tables, columns]);
  const shown = useMemo(() => search(query), [search, query]);

  const groups = [...Map.groupBy(shown, (e) => e.group)];
  const itemId = (e: Entry) => `${e.group}${e.id}`.trim();
  const selected = shown.some((e) => itemId(e) === active) ? active : shown[0] ? itemId(shown[0]) : "";
  const choose = (entry: Entry) => { close(); entry.run(); };
  /** The list can lag behind fast typing. Enter must act on what was typed, not on what is still drawn. */
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing || value.trim() === query) return;
    e.preventDefault();
    const first = search(value.trim())[0];
    if (first) choose(first);
  };
  return (
    <Command onKeyDown={onKeyDown} shouldFilter={false} loop label="Search and commands" value={selected} onValueChange={setActive}>
      <div className="flex items-center gap-2.5 border-b border-line px-4">
        <Search className="size-4 shrink-0 text-ink-3" />
        <Command.Input
          autoFocus
          value={value}
          onValueChange={(text) => { setValue(text); setActive(""); }}
          placeholder={connection ? `Search ${connection.name}, or type a command` : "Type a command"}
          className="h-12 w-full bg-transparent text-base outline-none placeholder:text-ink-3"
        />
      </div>
      <Command.List className="max-h-[min(24rem,60vh)] overflow-y-auto overscroll-contain p-1.5">
        <Command.Empty className="px-4 py-10 text-center text-sm text-ink-2">Nothing matches “{value}”.</Command.Empty>
        {groups.map(([group, entries]) => (
          <Command.Group key={group} heading={group} className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-ink-3">
            {entries.map((entry) => (
              <Command.Item
                key={itemId(entry)}
                value={itemId(entry)}
                onSelect={() => choose(entry)}
                className="group flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-sm data-[selected=true]:bg-hover pointer-coarse:h-11"
              >
                {entry.icon}
                <span className="truncate">{entry.label}</span>
                {entry.hint && <span className="truncate text-xs text-ink-3">{entry.hint}</span>}
                <CornerDownLeft className="ml-auto size-3.5 text-ink-3 opacity-0 group-data-[selected=true]:opacity-100" />
              </Command.Item>
            ))}
          </Command.Group>
        ))}
      </Command.List>
      <div className="hidden items-center gap-4 border-t border-line px-4 py-2 text-xs text-ink-3 sm:flex">
        <span className="flex items-center gap-1.5"><Kbd keys={["↑", "↓"]} /> to move</span>
        <span className="flex items-center gap-1.5"><Kbd keys={["↵"]} /> to open</span>
        <span className="flex items-center gap-1.5"><Kbd keys={["Esc"]} /> to close</span>
      </div>
    </Command>
  );
}
