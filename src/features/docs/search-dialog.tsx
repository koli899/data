"use client";
import { useQuery } from "@tanstack/react-query";
import { Command } from "cmdk";
import { CornerDownLeft, FileText, Hash, Search } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { Dialog as D } from "radix-ui";
import { createContext, useCallback, useContext, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from "react";
import { useReturnFocus } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { docHref, GROUPS, type Slug } from "./pages";
import { marked, searchDocs, type Hit } from "./search";
import type { Entry } from "./text";
import { goTo } from "./toc";

const Opener = createContext<() => void>(() => {});

/** Holds the search dialog, and opens it with Ctrl K or "/" from anywhere in the documentation. */
export function DocsSearch({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const returnFocus = useReturnFocus(open);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      const wanted = (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) || (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey);
      // Not over another dialog, such as an enlarged picture or the menu.
      if (!wanted || document.querySelector("[role=dialog][data-state=open]:not([data-docs-search])")) return;
      e.preventDefault();
      setOpen(true);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <Opener value={useCallback(() => setOpen(true), [])}>
      {children}
      <D.Root open={open} onOpenChange={setOpen}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-[60] bg-overlay duration-150 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
          <D.Content data-docs-search onCloseAutoFocus={returnFocus} aria-describedby={undefined} className="fixed inset-x-3 top-3 z-[60] overflow-hidden rounded-xl bg-raised shadow-pop outline-none duration-150 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-98 data-[state=open]:zoom-in-98 sm:inset-x-auto sm:left-1/2 sm:top-[12vh] sm:w-[42rem] sm:-translate-x-1/2">
            <D.Title className="sr-only">Search the documentation</D.Title>
            {open && <Body close={() => setOpen(false)} />}
          </D.Content>
        </D.Portal>
      </D.Root>
    </Opener>
  );
}

/** Looks like a field and opens the search. */
export function SearchButton({ large, className }: { large?: boolean; className?: string }) {
  const open = useContext(Opener);
  return (
    <button type="button" onClick={open} className={cn("group flex items-center border border-line-strong bg-raised text-ink-2 shadow-lift transition-colors hover:border-ink-3 hover:text-ink", large ? "h-13 w-full gap-3 rounded-lg px-4 text-lg" : "h-8 gap-2 rounded-md px-2.5 text-sm pointer-coarse:h-10", className)}>
      <Search className={large ? "size-5 shrink-0" : "size-4 shrink-0"} aria-hidden />
      <span className="truncate">{large ? "Search the documentation" : "Search the docs"}</span>
      <Kbd keys={["mod", "K"]} className="ml-auto pl-3 pointer-coarse:hidden" />
    </button>
  );
}
export function SearchIconButton({ className }: { className?: string }) {
  const open = useContext(Opener);
  return <button type="button" aria-label="Search the documentation" onClick={open} className={cn("flex size-10 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-hover hover:text-ink", className)}><Search className="size-4.5" /></button>;
}

async function loadEntries(): Promise<Entry[]> {
  const answer = await fetch("/docs/search.json");
  if (!answer.ok) throw new Error(`Search index: ${answer.status}`);
  return answer.json();
}
const PAGES_ONLY: Entry[] = GROUPS.flatMap((g) => g.pages.map((p) => ({ slug: p.slug, page: p.title, group: g.title, id: "", title: p.title, text: p.about })));

function Body({ close }: { close: () => void }) {
  const router = useRouter();
  const on = useParams<{ slug?: string }>().slug;
  const { data, isError } = useQuery({ queryKey: ["docs-search"], queryFn: loadEntries, staleTime: Infinity });
  const [value, setValue] = useState("");
  const [active, setActive] = useState("");
  const query = useDeferredValue(value.trim());
  // Titles can be searched while the texts are on their way.
  const entries = data ?? PAGES_ONLY;
  const hits: Hit[] = useMemo(() => (query ? searchDocs(entries, query, on) : PAGES_ONLY.map((e) => ({ ...e, snippet: e.text }))), [entries, query, on]);
  const groups = [...Map.groupBy(hits, (h) => (query ? h.page : h.group))];
  const idOf = (h: Hit) => `${h.slug}#${h.id}`;
  const selected = hits.some((h) => idOf(h) === active) ? active : hits[0] ? idOf(hits[0]) : "";
  const choose = (h: Hit) => {
    close();
    // On the same page there is nothing to load. The dialog has to be gone first, because it holds the page still.
    if (h.slug === on && h.id) requestAnimationFrame(() => goTo(h.id));
    else router.push(docHref(h.slug as Slug, h.id));
  };
  return (
    <Command shouldFilter={false} loop label="Search the documentation" value={selected} onValueChange={setActive}
      onKeyDown={(e) => {
        // The list can lag behind fast typing. Enter acts on what was typed.
        if (e.key !== "Enter" || e.nativeEvent.isComposing || value.trim() === query) return;
        e.preventDefault();
        const first = searchDocs(entries, value, on)[0];
        if (first) choose(first);
      }}>
      <div className="flex items-center gap-2.5 border-b border-line px-4">
        <Search className="size-4 shrink-0 text-ink-3" />
        <Command.Input autoFocus value={value} onValueChange={(text) => { setValue(text); setActive(""); }} placeholder="Search the documentation" className="h-13 w-full bg-transparent text-lg outline-none placeholder:text-ink-3" />
      </div>
      <Command.List className="max-h-[min(30rem,64dvh)] overflow-y-auto overscroll-contain p-1.5">
        <Command.Empty className="px-4 py-12 text-center text-base text-ink-2">{data || isError ? <>Nothing matches “{value}”. Try one word, such as <em className="not-italic text-ink">export</em> or <em className="not-italic text-ink">password</em>.</> : "Loading the texts…"}</Command.Empty>
        {groups.map(([group, found]) => (
          <Command.Group key={group} heading={group} className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-ink-3">
            {found.map((h) => (
              <Command.Item key={idOf(h)} value={idOf(h)} onSelect={() => choose(h)} className="group flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 data-[selected=true]:bg-hover">
                {h.id ? <Hash className="size-4 shrink-0 text-ink-3" /> : <FileText className="size-4 shrink-0 text-verdigris" />}
                <span className="min-w-0 flex-1"><span className="block truncate text-base font-medium"><Marked text={h.title} query={query} /></span><span className="block truncate text-sm text-ink-2"><Marked text={h.snippet} query={query} /></span></span>
                <CornerDownLeft className="size-3.5 shrink-0 text-ink-3 opacity-0 group-data-[selected=true]:opacity-100" />
              </Command.Item>
            ))}
          </Command.Group>
        ))}
        {isError && <p className="px-2.5 py-2 text-sm text-warn">Only page titles can be searched right now. The texts didn’t load.</p>}
      </Command.List>
      <div className="hidden items-center gap-4 border-t border-line px-4 py-2 text-xs text-ink-3 sm:flex">
        <span className="flex items-center gap-1.5"><Kbd keys={["↑", "↓"]} /> to move</span><span className="flex items-center gap-1.5"><Kbd keys={["↵"]} /> to open</span><span className="flex items-center gap-1.5"><Kbd keys={["Esc"]} /> to close</span>
      </div>
    </Command>
  );
}
const Marked = ({ text, query }: { text: string; query: string }) => marked(text, query).map((p, i) => (p.hit ? <mark key={i} className="bg-transparent font-semibold text-verdigris">{p.text}</mark> : p.text));
