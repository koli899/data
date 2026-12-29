"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ListTree, ListVideo, Lock, PanelRight, Pencil, Play, Plus, Save, Square, SquareTerminal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { toast } from "sonner";
import { SnapshotGate } from "@/components/db/snapshot-gate";
import { SqlCode } from "@/components/db/sql-code";
import { Button } from "@/components/ui/button";
import { Confirm, Dialog, Sheet } from "@/components/ui/dialog";
import { EmptyState, Skeleton } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/field";
import { Kbd } from "@/components/ui/kbd";
import { Select } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { api, errorMessage } from "@/lib/api";
import { useMedia, useUrlState } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import type { ConnectionDto } from "@/shared/connection";
import type { DatabaseSnapshot } from "@/shared/metadata";
import { explainShell } from "@/shared/mongo/classify";
import { ROW_LIMITS, type SavedQuery } from "@/shared/query";
import { classify, dialectOf, splitStatements } from "@/shared/sql";
import { termsFor } from "@/shared/terms";
import { EMPTY_SPACE, useRuns, useSql, type SqlTab } from "@/stores/sql";
import { SqlEditor, type EditorHandle } from "./editor";
import { Results } from "./results";
import { savedKey, Side } from "./side";
import { useRunner, type Target } from "./use-runner";

const TIMEOUTS = [5, 30, 60, 120];

export function SqlPage() {
  return (
    <SnapshotGate skeleton={<div className="flex h-full flex-col"><div className="flex h-11 items-center gap-3 border-b border-line px-4"><Skeleton className="h-4 w-24" /><Skeleton className="h-4 w-24" /></div><div className="space-y-3 p-5"><Skeleton className="h-3.5 w-2/5" /><Skeleton className="h-3.5 w-3/5" /></div></div>}>
      {(snapshot, connection) => <Playground key={connection.id} snapshot={snapshot} connection={connection} />}
    </SnapshotGate>
  );
}

function Playground({ snapshot, connection }: { snapshot: DatabaseSnapshot; connection: ConnectionDto }) {
  const id = connection.id;
  const [params, setParams] = useUrlState();
  const { tabs, active } = useSql((s) => s.spaces[id]) ?? EMPTY_SPACE;
  const { open, close, activate, edit, set } = useSql.getState();
  const limit = useSql((s) => s.limit), timeoutMs = useSql((s) => s.timeoutMs), sideOpen = useSql((s) => s.sideOpen);
  const [ready, setReady] = useState(false);
  const wide = useMedia("(min-width: 1100px)");
  const [sheet, setSheet] = useState(false);
  const [sideTab, setSideTab] = useState<"saved" | "history">("saved");
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState<Target[] | null>(null);
  const editor = useRef<EditorHandle | null>(null);
  const tab = tabs.find((t) => t.id === active);
  const run = useRuns((s) => (tab ? s.runs[tab.id] : undefined));
  const dialect = dialectOf(connection.engine), words = termsFor(connection.engine);
  const { run: execute, runAll, cancel } = useRunner(id, dialect);
  const statements = useMemo(() => splitStatements(tab?.sql ?? "", dialect), [tab?.sql, dialect]);

  // Restore saved tabs, then honour ?new=1 and ?sql= from links elsewhere in the app.
  const asked = params.get("new"), incoming = params.get("sql");
  useEffect(() => {
    void Promise.resolve(useSql.persist.hasHydrated() ? undefined : useSql.persist.rehydrate()).then(() => {
      const space = useSql.getState().spaces[id] ?? EMPTY_SPACE;
      const current = space.tabs.find((t) => t.id === space.active);
      if (asked || incoming) {
        if (current && !current.sql.trim()) edit(id, current.id, { sql: incoming ?? "" });
        else open(id, { sql: incoming ?? "" });
        setParams({ new: null, sql: null });
      } else if (!space.tabs.length) open(id);
      setReady(true);
    });
  }, [asked, incoming, id, open, edit, setParams]);

  const writes = connection.allowWrites && !connection.isSample;
  const start = (explain = false) => {
    const target = editor.current?.statement();
    if (!tab || !target?.text.trim()) return toast("Write a query first");
    const prefix = dialect === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN ";
    const next = !explain ? target : dialect === "mongo" ? { text: explainShell(target.text), start: target.start } : { text: prefix + target.text, start: target.start - prefix.length };
    const kind = classify(next.text, dialect);
    if (!kind.readOnly && writes) return setAsking([next]);
    void execute(tab, next);
  };
  const startAll = () => {
    if (!tab) return;
    if (writes && statements.some((s) => !classify(s.text, dialect).readOnly)) setAsking(statements);
    else void runAll(tab, statements);
  };
  const openQuery = (q: { name?: string; sql: string }) => {
    if (tab && !tab.sql.trim()) edit(id, tab.id, q);
    else open(id, q);
    setSheet(false);
  };

  if (!ready) return null;
  const danger = asking?.some((s) => classify(s.text, dialect).destructive) ?? false;
  const many = (asking?.length ?? 0) > 1;
  const side = <Side connectionId={id} onOpen={openQuery} tab={sideTab} onTab={setSideTab} />;

  return (
    <div className="flex h-full">
      <h1 className="sr-only">{dialect === "mongo" ? "Playground" : "SQL Playground"}</h1>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-10 shrink-0 items-stretch border-b border-line bg-canvas pointer-coarse:h-12">
          <div role="tablist" aria-label="Open queries" className="scrollbar-none flex min-w-0 overflow-x-auto">
            {tabs.map((t) => <TabButton key={t.id} tab={t} active={t.id === active} onSelect={() => activate(id, t.id)} onClose={() => { close(id, t.id); useRuns.getState().put(t.id, null); }} onRename={(name) => edit(id, t.id, { name })} />)}
          </div>
          <Tooltip label="New query"><Button variant="ghost" size="icon-sm" className="mx-1.5 self-center" aria-label="New query" onClick={() => open(id)}><Plus /></Button></Tooltip>
          <Tooltip label="Saved and recent queries"><Button variant="ghost" size="icon-sm" className={cn("ml-auto mr-2 self-center", wide && sideOpen && "bg-active text-ink")} aria-label="Saved and recent queries" aria-pressed={wide ? sideOpen : sheet} onClick={() => (wide ? set({ sideOpen: !sideOpen }) : setSheet(true))}><PanelRight /></Button></Tooltip>
        </div>
        {!tab ? (
          <EmptyState className="flex-1" icon={<SquareTerminal />} title="No query open" action={<Button variant="primary" onClick={() => open(id)}><Plus /> New query</Button>}>Open one from Saved or Recent, or start a new one.</EmptyState>
        ) : (
          <Group orientation="vertical" className="min-h-0 flex-1">
            <Panel defaultSize="45" minSize={120} className="flex flex-col">
              <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-line px-3 pointer-coarse:h-13">
                {run?.status === "running"
                  ? <Button size="sm" onClick={() => void cancel(tab.id)}><Square className="fill-current" /> Cancel</Button>
                  : <Button size="sm" variant="primary" onClick={() => start()}><Play className="fill-current" /> Run <Kbd keys={["mod", "↵"]} inverted className="ml-0.5 max-md:hidden pointer-coarse:hidden" /></Button>}
                {statements.length > 1 && <Button size="sm" onClick={startAll} disabled={run?.status === "running"}><ListVideo /> Run all {statements.length}</Button>}
                <Tooltip label="Show how the database would run this"><Button size="sm" variant="ghost" onClick={() => start(true)}><ListTree /> Explain</Button></Tooltip>
                <Button size="sm" variant="ghost" onClick={() => (tab.sql.trim() ? setSaving(true) : toast("Write a query first"))}><Save /> Save</Button>
                <span className="ml-auto" />
                <Tooltip label={writes ? "Statements that change data ask for confirmation first" : connection.isSample ? "The sample database can't be changed" : "Writes are off for this connection"}>
                  <span tabIndex={0} className="flex items-center gap-1.5 whitespace-nowrap rounded-sm text-xs text-ink-2 max-md:hidden">{writes ? <><Pencil className="size-3.5 text-warn" /> Writes ask first</> : <><Lock className="size-3.5 text-ok" /> Read-only</>}</span>
                </Tooltip>
                <Select size="sm" className={cn("ml-2 max-sm:hidden", dialect === "mongo" ? "w-36" : "w-28")} aria-label={`Most ${words.rows} to show`} value={String(limit)} onValueChange={(v) => set({ limit: Number(v) })} options={ROW_LIMITS.map((n) => ({ value: String(n), label: `${n} ${words.rows}` }))} />
                <Select size="sm" className="w-28 max-lg:hidden" aria-label="Time limit" value={String(timeoutMs / 1000)} onValueChange={(v) => set({ timeoutMs: Number(v) * 1000 })} options={TIMEOUTS.map((n) => ({ value: String(n), label: `${n} s limit` }))} />
              </div>
              <div className="min-h-0 flex-1"><SqlEditor tabId={tab.id} value={tab.sql} onChange={(sql) => edit(id, tab.id, { sql })} snapshot={snapshot} failure={run?.status === "failed" ? run.failure : null} onRun={() => start()} onSave={() => setSaving(true)} handleRef={editor} /></div>
            </Panel>
            <Separator className="group relative h-px bg-line-strong outline-none after:absolute after:inset-x-0 after:-top-1 after:h-2 hover:bg-verdigris data-[separator=active]:bg-verdigris focus-visible:bg-verdigris" />
            <Panel minSize={96} className="overflow-hidden">
              <Results run={run} name={tab.name} connectionId={id} onCancel={() => void cancel(tab.id)} onReveal={(l, c) => editor.current?.reveal(l, c)} />
            </Panel>
          </Group>
        )}
      </div>
      {wide && sideOpen && <aside className="w-72 shrink-0 border-l border-line">{side}</aside>}
      {!wide && <Sheet open={sheet} onOpenChange={setSheet} title="Queries">{side}</Sheet>}
      {tab && <SaveDialog key={tab.id + saving} open={saving} onOpenChange={setSaving} connectionId={id} tab={tab} onSaved={(q) => { edit(id, tab.id, { name: q.name }); setSideTab("saved"); }} />}
      <Confirm open={asking !== null} onOpenChange={() => setAsking(null)} danger={danger} title={danger ? (many ? "Run this destructive script?" : "Run this destructive statement?") : many ? "This script changes the database" : "This statement changes the database"} confirmLabel={danger ? "Run anyway" : many ? `Run ${asking?.length} statements` : "Run statement"}
        onConfirm={() => { if (tab && asking) void (many ? runAll(tab, asking, true) : execute(tab, asking[0], true)); setAsking(null); }}
        description={asking && <><p>{danger ? `It can remove data, or rewrite every ${words.row} of a ${words.table}. There is no undo.` : <>It will run on <b className="font-medium text-ink">{connection.name}</b> and {dialect === "mongo" ? "take effect" : "be committed"} right away.</>}{many && " Statements run one at a time and stop at the first error."}</p><SqlCode sql={asking.map((s) => s.text).join(";\n\n")} className="mt-3 max-h-48 rounded-md bg-sunken p-3" /></>} />
    </div>
  );
}

function TabButton({ tab, active, onSelect, onClose, onRename }: { tab: SqlTab; active: boolean; onSelect: () => void; onClose: () => void; onRename: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  const running = useRuns((s) => s.runs[tab.id]?.status === "running");
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => { if (active) el.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [active]);
  const finish = (name: string) => { if (name.trim()) onRename(name.trim().slice(0, 60)); setEditing(false); };
  return (
    <div ref={el} className={cn("group relative flex shrink-0 items-center border-r border-line pl-3 pr-1 text-xs", active ? "bg-panel text-ink" : "text-ink-2 hover:bg-hover")}>
      {active && <span className="absolute inset-x-0 top-0 h-0.5 bg-ink" />}
      {editing ? (
        <input autoFocus defaultValue={tab.name} aria-label="Query name" onFocus={(e) => e.target.select()} onBlur={(e) => finish(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") finish(e.currentTarget.value); if (e.key === "Escape") setEditing(false); }} className="w-28 rounded-sm bg-raised px-1 outline-1 outline-verdigris" />
      ) : (
        <button type="button" role="tab" aria-selected={active} onClick={onSelect} onDoubleClick={() => setEditing(true)} title="Double-click to rename" className="focus-inset h-full max-w-44 truncate rounded-sm">{running ? "Running…" : tab.name}</button>
      )}
      <button type="button" aria-label={`Close ${tab.name}`} onClick={onClose} className={cn("ml-1 flex size-5 items-center justify-center rounded text-ink-3 hover:bg-active hover:text-ink focus-visible:opacity-100 pointer-coarse:size-9 pointer-coarse:opacity-100", !active && "opacity-0 group-hover:opacity-100")}><X className="size-3" /></button>
    </div>
  );
}

function SaveDialog({ open, onOpenChange, connectionId, tab, onSaved }: { open: boolean; onOpenChange: (open: boolean) => void; connectionId: string; tab: SqlTab; onSaved: (query: SavedQuery) => void }) {
  const client = useQueryClient();
  const [name, setName] = useState(/^Query \d+$/.test(tab.name) ? "" : tab.name);
  const save = useMutation({
    mutationFn: () => api<SavedQuery>("/saved-queries", { body: { connectionId, name, sql: tab.sql } }),
    onSuccess: (q) => { void client.invalidateQueries({ queryKey: savedKey(connectionId) }); onSaved(q); onOpenChange(false); toast.success(`Saved “${q.name}”`); },
  });
  const submit = (e: FormEvent) => { e.preventDefault(); if (name.trim()) save.mutate(); };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Save query" footer={<><Button onClick={() => onOpenChange(false)}>Cancel</Button><Button variant="primary" form="save-query" type="submit" loading={save.isPending} disabled={!name.trim()}>Save</Button></>}>
      <form id="save-query" onSubmit={submit}>
        <Field label="Name" error={save.isError ? errorMessage(save.error) : undefined}>{(p) => <Input {...p} autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Revenue by month" />}</Field>
      </form>
    </Dialog>
  );
}
