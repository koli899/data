"use client";
import { ListFilter, Plus, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { FILTER_OPS, type Filter, type FilterOp } from "@/shared/browse";
import type { ColumnMeta, EngineId, TableMeta } from "@/shared/metadata";

const COMPARE: FilterOp[] = ["eq", "neq", "gt", "gte", "lt", "lte", "in", "null", "notnull"];
/** A MongoDB field can hold a list or several types, and a condition is about the values themselves. */
function opsForTypes({ type, lists }: ColumnMeta): FilterOp[] {
  const types = type.split(" | ").map((t) => t.replace(/\[\]$/, "")).filter((t) => t && t !== "null" && t !== "array");
  const only = (...wanted: string[]) => types.length > 0 && types.every((t) => wanted.includes(t));
  if (only("object", "dbRef")) return ["null", "notnull"];
  if (only("bool")) return ["eq", "null", "notnull"];
  if (only("objectId")) return ["eq", "neq", "in", ...(lists ? [] : ["starts" as const]), "null", "notnull"];
  if (only("uuid", "binData")) return ["eq", "neq", "in", "null", "notnull"];
  return types.length && !types.includes("string") ? COMPARE : ["contains", "eq", "neq", "starts", "in", ...(only("string") ? [] : COMPARE.slice(2, 6)), "null", "notnull"];
}

const opsFor = (column: ColumnMeta | undefined, engine: EngineId): FilterOp[] => {
  if (engine === "mongodb" && column?.family !== "enum") return column ? opsForTypes(column) : ["eq", "neq", "contains", "starts", "gt", "gte", "lt", "lte", "in", "null", "notnull"];
  switch (column?.family) {
    case "number": case "datetime": return ["eq", "neq", "gt", "gte", "lt", "lte", "in", "null", "notnull"];
    case "boolean": return ["eq", "null", "notnull"];
    case "enum": return ["eq", "neq", "in", "null", "notnull"];
    case "uuid": return ["eq", "neq", "in", "starts", "null", "notnull"];
    case "json": case "array": case "binary": case "other": return ["contains", "null", "notnull"];
    default: return ["contains", "eq", "neq", "starts", "in", "null", "notnull"];
  }
};

/** NULL is a word of SQL. */
const labelFor = (op: FilterOp, engine: EngineId) => (engine === "mongodb" && op === "null" ? "has no value" : engine === "mongodb" && op === "notnull" ? "has a value" : FILTER_OPS[op].label);

function FilterEditor({ engine, table, initial, onApply, onRemove }: { engine: EngineId; table: TableMeta; initial: Filter; onApply: (f: Filter) => void; onRemove?: () => void }) {
  const [draft, setDraft] = useState(initial);
  const column = table.columns.find((c) => c.name === draft.column);
  const ops = opsFor(column, engine);
  const op = ops.includes(draft.op) ? draft.op : ops[0];
  const { needsValue } = FILTER_OPS[op];
  const choices = column?.family === "boolean" ? ["true", "false"] : column?.enumValues && op !== "in" ? column.enumValues : null;
  const ready = !needsValue || draft.value !== "";
  return (
    <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (ready) onApply({ ...draft, op, value: needsValue ? draft.value : "" }); }}>
      <Select aria-label="Column" value={draft.column} onValueChange={(name) => setDraft({ column: name, op: opsFor(table.columns.find((c) => c.name === name), engine)[0], value: "" })}
        options={[...(column ? [] : [{ value: draft.column, label: draft.column }]), ...table.columns.map((c) => ({ value: c.name, label: c.name, hint: c.type.length < 18 ? c.type : undefined }))]} />
      <Select aria-label="Condition" value={op} onValueChange={(v) => setDraft({ ...draft, op: v as FilterOp })} options={ops.map((o) => ({ value: o, label: labelFor(o, engine) }))} />
      {needsValue && (choices
        ? <Select aria-label="Value" value={draft.value} placeholder="Choose a value" onValueChange={(value) => setDraft({ ...draft, value })} options={choices.map((v) => ({ value: v, label: v }))} />
        : <Input aria-label="Value" autoFocus value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} placeholder={op === "in" ? "one, two, three" : column?.family === "datetime" ? "2026-01-31" : "Value"} spellCheck={false} />)}
      <div className="mt-1 flex justify-between gap-2">
        {onRemove ? <Button variant="danger-ghost" size="sm" onClick={onRemove}>Remove</Button> : <span />}
        <Button type="submit" variant="primary" size="sm" disabled={!ready}>Apply filter</Button>
      </div>
    </form>
  );
}

export function FilterBar({ engine, table, filters, onChange, draft, onDraft }: { engine: EngineId; table: TableMeta; filters: Filter[]; onChange: (f: Filter[]) => void; draft: string | null; onDraft: (column: string | null) => void }) {
  const [editing, setEditing] = useState<number | null>(null);
  const first = (name: string): Filter => ({ column: name, op: opsFor(table.columns.find((c) => c.name === name), engine)[0], value: "" });
  return (
    <>
      {filters.map((f, i) => (
        <Popover key={`${i}${f.column}${f.op}${f.value}`} open={editing === i} onOpenChange={(o) => setEditing(o ? i : null)}>
          <span className="flex h-7 max-w-full items-center rounded-md bg-verdigris-soft text-xs pointer-coarse:h-9">
            <PopoverTrigger asChild>
              <button type="button" className="flex h-full min-w-0 items-center gap-1 rounded-l-md pl-2 pr-1.5">
                <span className="truncate font-medium">{f.column}</span>
                <span className="whitespace-nowrap text-ink-2">{labelFor(f.op, engine)}</span>
                {f.value !== "" && <span className="max-w-40 truncate font-mono text-2xs">{f.value}</span>}
              </button>
            </PopoverTrigger>
            <button type="button" aria-label={`Remove filter on ${f.column}`} onClick={() => onChange(filters.filter((_, x) => x !== i))} className="flex h-full items-center rounded-r-md px-1.5 text-ink-3 hover:text-ink"><X className="size-3" /></button>
          </span>
          <PopoverContent align="start" className="w-64">
            <FilterEditor engine={engine} table={table} initial={f} onApply={(next) => { onChange(filters.map((x, n) => (n === i ? next : x))); setEditing(null); }} onRemove={() => { onChange(filters.filter((_, x) => x !== i)); setEditing(null); }} />
          </PopoverContent>
        </Popover>
      ))}
      <Popover open={draft !== null} onOpenChange={(o) => onDraft(o ? table.columns[0]?.name ?? null : null)}>
        <PopoverTrigger asChild>
          {filters.length
            ? <Button variant="ghost" size="icon-sm" aria-label="Add another filter"><Plus /></Button>
            : <Button variant="ghost" size="sm"><ListFilter /> Filter</Button>}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64">
          {draft !== null && <FilterEditor key={draft} engine={engine} table={table} initial={first(draft)} onApply={(f) => { onChange([...filters, f]); onDraft(null); }} />}
        </PopoverContent>
      </Popover>
    </>
  );
}
