"use client";
import { ArrowRight, KeyRound, Lock, Plus, Trash2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/controls";
import { Input, Label } from "@/components/ui/field";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger, Popover, PopoverContent, PopoverTrigger } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { ACTIONS, actionsFor, COMMON_TYPES, FIRST_TYPE, newColumn, type Draft, type DraftColumn, type DraftRelation, type DraftTable, type Problem } from "@/shared/design";
import type { Dialect } from "@/shared/sql";
import { shortType } from "@/shared/format";
import type { ReferentialAction } from "@/shared/metadata";

type Change = (fn: (draft: Draft) => Draft, merge?: string) => void;
const Head = ({ title, onClose }: { title: ReactNode; onClose: () => void }) => <header className="flex items-center gap-2 border-b border-line py-2.5 pl-4 pr-2.5"><h2 className="min-w-0 flex-1 truncate text-base font-semibold">{title}</h2><Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}><X /></Button></header>;
const cell = "h-8 min-w-0 rounded-md border border-transparent bg-transparent px-2 text-sm outline-none hover:border-line-strong focus:border-verdigris focus:bg-panel pointer-coarse:h-11";

export function TableEditor({ table, draft, dialect, schemas, problems, change, onClose, onRemove, onReference, onSelectRelation }: {
  table: DraftTable; draft: Draft; dialect: Dialect; schemas: string[]; problems: Problem[]; change: Change; onClose: () => void; onRemove: () => void; onReference: (target: string) => void; onSelectRelation: (id: string) => void;
}) {
  const edit = (fn: (t: DraftTable) => DraftTable, merge?: string) => change((d) => ({ ...d, tables: d.tables.map((t) => (t.id === table.id ? fn(t) : t)) }), merge);
  const editColumn = (id: string, next: Partial<DraftColumn>, merge?: string) => edit((t) => ({ ...t, columns: t.columns.map((c) => (c.id === id ? { ...c, ...next } : c)) }), merge && `${id}:${merge}`);
  const removeColumn = (id: string) => change((d) => ({ tables: d.tables.map((t) => (t.id === table.id ? { ...t, columns: t.columns.filter((c) => c.id !== id) } : t)), relations: d.relations.filter((r) => r.sourceColumn !== id && r.targetColumn !== id) }));
  const links = draft.relations.filter((r) => r.source === table.id);
  const targets = draft.tables.filter((t) => t.columns.some((c) => c.primary || c.unique));
  return (
    <>
      <Head title={table.existing ? <span className="flex items-center gap-2">{table.schema}.{table.name}<Lock className="size-3.5 text-ink-3" /></span> : "Table"} onClose={onClose} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {table.existing ? <p className="px-4 pt-3 text-sm text-ink-2">This table is already in the database. You can add columns and relationships to it.</p> : (
          <div className="grid grid-cols-[7.5rem_1fr] gap-2.5 px-4 pt-3">
            <div className="flex flex-col gap-1.5"><Label htmlFor="table-schema">Schema</Label><Input id="table-schema" list="draft-schemas" value={table.schema} onChange={(e) => edit((t) => ({ ...t, schema: e.target.value }), `${table.id}:schema`)} spellCheck={false} /><datalist id="draft-schemas">{schemas.map((s) => <option key={s} value={s} />)}</datalist></div>
            <div className="flex flex-col gap-1.5"><Label htmlFor="table-name">Name</Label><Input id="table-name" autoFocus={/^new_table/.test(table.name)} onFocus={(e) => /^new_table/.test(table.name) && e.target.select()} value={table.name} onChange={(e) => edit((t) => ({ ...t, name: e.target.value }), `${table.id}:name`)} spellCheck={false} /></div>
          </div>
        )}
        {problems.length > 0 && <ul className="mx-4 mt-3 space-y-1 rounded-md bg-warn-soft px-3 py-2 text-xs text-warn">{problems.map((p, i) => <li key={i}>{p.text}</li>)}</ul>}
        <div className="px-2 pt-4">
          <h3 className="mb-1 px-2 text-xs font-medium text-ink-2">Columns</h3>
          <ul>
            {table.columns.map((c) => (
              <li key={c.id} className="group flex items-center gap-0.5">
                {c.existing ? (
                  <span className="flex h-7 min-w-0 flex-1 items-center gap-2 px-2 text-sm text-ink-2">{c.primary && <KeyRound className="size-3.5 shrink-0 text-copper" />}<span className="truncate">{c.name}</span><span className="ml-auto truncate font-mono text-xs text-ink-3">{shortType(c.type)}</span></span>
                ) : (
                  <>
                    <button type="button" aria-label={`${c.name || "Column"}: primary key`} aria-pressed={c.primary} disabled={table.existing} title="Primary key" onClick={() => editColumn(c.id, { primary: !c.primary, nullable: c.primary ? c.nullable : false })} className={cn("flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-hover disabled:opacity-0 pointer-coarse:size-10", c.primary ? "text-copper" : "text-ink-3/45")}><KeyRound className="size-3.5" /></button>
                    <input value={c.name} placeholder="name" aria-label="Column name" spellCheck={false} onChange={(e) => editColumn(c.id, { name: e.target.value }, "name")} className={cn(cell, "flex-1")} />
                    <input value={c.type} list="draft-types" aria-label={`Type of ${c.name || "column"}`} spellCheck={false} onChange={(e) => editColumn(c.id, { type: e.target.value }, "type")} className={cn(cell, "w-32 font-mono text-xs [&::-webkit-calendar-picker-indicator]:!hidden")} />
                    <ColumnOptions column={c} dialect={dialect} onChange={(next, merge) => editColumn(c.id, next, merge)} onRemove={() => removeColumn(c.id)} />
                  </>
                )}
              </li>
            ))}
          </ul>
          <datalist id="draft-types">{COMMON_TYPES[dialect].map((t) => <option key={t} value={t} />)}</datalist>
          <div className="flex flex-wrap gap-1.5 px-2 pt-2">
            <Button size="sm" onClick={() => edit((t) => ({ ...t, columns: [...t.columns, newColumn({ name: `column_${t.columns.length + 1}`, type: FIRST_TYPE[dialect] })] }))}><Plus /> Column</Button>
            <Menu>
              <MenuTrigger asChild><Button size="sm" disabled={!targets.length}><ArrowRight /> Reference</Button></MenuTrigger>
              <MenuContent align="start" className="max-h-72"><MenuLabel>Add a column that points to</MenuLabel>{targets.map((t) => <MenuItem key={t.id} onSelect={() => onReference(t.id)}>{t.schema}.{t.name}{t.id === table.id && <span className="ml-auto text-xs text-ink-3">itself</span>}</MenuItem>)}</MenuContent>
            </Menu>
          </div>
        </div>
        {links.length > 0 && (
          <div className="px-2 pb-2 pt-5">
            <h3 className="mb-1 px-2 text-xs font-medium text-ink-2">Relationships</h3>
            <ul>{links.map((r) => { const target = draft.tables.find((t) => t.id === r.target); return <li key={r.id}><button type="button" onClick={() => onSelectRelation(r.id)} className="focus-inset flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-hover"><span className="truncate">{table.columns.find((c) => c.id === r.sourceColumn)?.name}</span><ArrowRight className="size-3.5 shrink-0 text-verdigris" /><span className="truncate text-ink-2">{target?.schema}.{target?.name}</span></button></li>; })}</ul>
          </div>
        )}
      </div>
      <footer className="border-t border-line px-4 py-2.5"><Button size="sm" variant="danger-ghost" className="-ml-2" onClick={onRemove}><Trash2 /> {table.existing ? "Take off the canvas" : "Delete table"}</Button></footer>
    </>
  );
}

function ColumnOptions({ column: c, dialect, onChange, onRemove }: { column: DraftColumn; dialect: Dialect; onChange: (next: Partial<DraftColumn>, merge?: string) => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const summary = [!c.nullable && !c.primary && "required", c.unique && "unique", c.default && "default"].filter(Boolean).join(", ");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><button type="button" aria-label={`Options for ${c.name || "column"}${summary ? `: ${summary}` : ""}`} title={summary || "Optional"} className={cn("flex h-7 w-8 shrink-0 items-center justify-center rounded-md font-mono text-xs hover:bg-hover pointer-coarse:size-10", summary ? "text-ink" : "text-ink-3")}>{c.primary ? "…" : c.nullable ? "?" : c.unique ? "!u" : "!"}</button></PopoverTrigger>
      <PopoverContent align="end" className="w-60 space-y-3">
        <label className="flex cursor-pointer items-center gap-2.5 text-sm"><Checkbox label="Required" checked={!c.nullable} onCheckedChange={(v) => !c.primary && onChange({ nullable: !v })} /> Required (NOT NULL)</label>
        <label className="flex cursor-pointer items-center gap-2.5 text-sm"><Checkbox label="Unique" checked={c.unique || c.primary} onCheckedChange={(v) => !c.primary && onChange({ unique: v })} /> Unique</label>
        <div className="flex flex-col gap-1.5"><Label htmlFor={`default-${c.id}`}>Default</Label><Input id={`default-${c.id}`} value={c.default} onChange={(e) => onChange({ default: e.target.value }, "default")} placeholder={dialect === "mysql" ? "CURRENT_TIMESTAMP" : "now()"} spellCheck={false} className="font-mono text-xs" /></div>
        <Button size="sm" variant="danger-ghost" className="-ml-2" onClick={() => { setOpen(false); onRemove(); }}><Trash2 /> Delete column</Button>
      </PopoverContent>
    </Popover>
  );
}

const ACTION_LABEL: Record<ReferentialAction, string> = { "NO ACTION": "Stop the delete", RESTRICT: "Stop it immediately", CASCADE: "Delete these rows too", "SET NULL": "Set the column to NULL", "SET DEFAULT": "Set the column to its default" };

export function RelationEditor({ relation: r, draft, dialect, change, onClose, onRemove }: { relation: DraftRelation; draft: Draft; dialect: Dialect; change: Change; onClose: () => void; onRemove: () => void }) {
  const source = draft.tables.find((t) => t.id === r.source), target = draft.tables.find((t) => t.id === r.target);
  const a = source?.columns.find((c) => c.id === r.sourceColumn), b = target?.columns.find((c) => c.id === r.targetColumn);
  if (!source || !target || !a || !b) return null;
  const end = (label: string, t: DraftTable, c: DraftColumn) => <div><p className="text-xs text-ink-3">{label}</p><p className="text-sm font-medium">{t.schema}.{t.name}</p><p className="font-mono text-xs text-ink-2">{c.name} <span className="text-ink-3">{shortType(c.type)}</span></p></div>;
  return (
    <>
      <Head title={<>{source.name} <span className="font-normal text-verdigris">→</span> {target.name}</>} onClose={onClose} />
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
        {end("Source", source, a)}
        {end("Target", target, b)}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="on-delete">When a {target.name} row is deleted</Label>
          <Select id="on-delete" disabled={r.existing} value={r.onDelete} onValueChange={(v) => change((d) => ({ ...d, relations: d.relations.map((x) => (x.id === r.id ? { ...x, onDelete: v as ReferentialAction } : x)) }))} options={(r.existing ? ACTIONS : actionsFor(dialect)).map((v) => ({ value: v, label: ACTION_LABEL[v] }))} />
        </div>
      </div>
      <footer className="border-t border-line px-4 py-2.5">{r.existing ? <p className="text-xs text-ink-2">This relationship is already in the database.</p> : <Button size="sm" variant="danger-ghost" className="-ml-2" onClick={onRemove}><Trash2 /> Delete relationship</Button>}</footer>
    </>
  );
}
