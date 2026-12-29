"use client";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight, KeyRound } from "lucide-react";
import Link from "next/link";
import { TypeGlyph } from "@/components/db/glyphs";
import { useTerms } from "@/components/db/terms";
import { CellValue } from "@/components/grid/cell";
import { JsonView, showsAsJson } from "@/components/grid/json-view";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/dialog";
import { CopyButton, ErrorState, Skeleton } from "@/components/ui/feedback";
import { api, errorMessage } from "@/lib/api";
import { tableHref } from "@/lib/hooks";
import { keys } from "@/lib/queries";
import type { Cell, ResultColumn } from "@/shared/browse";
import { indexSnapshot } from "@/shared/derive";
import type { DatabaseSnapshot, RelationMeta, TableMeta } from "@/shared/metadata";
import { capital } from "@/shared/terms";
import { References } from "./references";

/** What the panel shows. Following a foreign key pushes another entry, so Back works. */
export type Inspect =
  | { kind: "cell"; tableId: string | null; column: ResultColumn; value: Cell; truncated: boolean; key: Record<string, string> | null }
  | { kind: "row"; tableId: string; columns: ResultColumn[]; row: Cell[]; key: Record<string, string> | null; partial: boolean }
  | { kind: "reference"; tableId: string; key: Record<string, string> };

export const rowKey = (table: TableMeta, columns: ResultColumn[], row: Cell[]): Record<string, string> | null => {
  if (!table.primaryKey.length) return null;
  const entries = table.primaryKey.map((k) => [k, row[columns.findIndex((c) => c.name === k)]] as const);
  return entries.every(([, v]) => v != null) ? (Object.fromEntries(entries) as Record<string, string>) : null;
};

/** The key of the row a foreign key points at, or null when any part is NULL. */
export const referenceOf = (relation: RelationMeta, columns: ResultColumn[], row: Cell[]): Inspect | null => {
  const key: Record<string, string> = {};
  for (const [i, column] of relation.sourceColumns.entries()) {
    const value = row[columns.findIndex((c) => c.name === column)];
    if (value == null) return null;
    key[relation.targetColumns[i]] = value;
  }
  return { kind: "reference", tableId: relation.target, key };
};

export function Inspector({ connectionId, snapshot, stack, onChange }: { connectionId: string; snapshot: DatabaseSnapshot; stack: Inspect[]; onChange: (stack: Inspect[]) => void }) {
  const current = stack.at(-1);
  const words = useTerms();
  const { tables, foreignKeys } = indexSnapshot(snapshot);
  const table = current?.tableId ? tables.get(current.tableId) : undefined;
  const needsFetch = Boolean(current && table && current.key && (current.kind === "reference" || (current.kind === "row" && current.partial) || (current.kind === "cell" && current.truncated)));
  const full = useQuery({
    queryKey: [...keys.browse(connectionId), "row", current?.tableId, current?.key],
    queryFn: () => api<{ columns: ResultColumn[]; row: Cell[] | null }>(`/connections/${connectionId}/row`, { body: { schema: table!.schema, table: table!.name, key: current!.key } }),
    enabled: needsFetch,
  });
  if (!current) return <Sheet open={false} onOpenChange={() => {}} title="Details">{null}</Sheet>;

  const title = current.kind === "cell" ? current.column.name : current.tableId;
  const header = (
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      {stack.length > 1 && <Button variant="ghost" size="icon-sm" className="-ml-1.5" aria-label="Back" onClick={() => onChange(stack.slice(0, -1))}><ArrowLeft /></Button>}
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">{title}</p>
        <p className="truncate text-xs text-ink-3">{current.kind === "cell" ? current.column.type : current.key ? Object.entries(current.key).map(([k, v]) => `${k} = ${v}`).join(", ") : "No primary key"}</p>
      </div>
    </div>
  );

  const open = (tableId: string, key: Record<string, string>) => onChange([...stack, { kind: "reference", tableId, key }]);
  let body;
  if (needsFetch && full.isPending) body = <div className="space-y-4 p-4">{["w-1/3", "w-2/3", "w-1/2", "w-3/4", "w-2/5"].map((w) => <Skeleton key={w} className={`h-4 ${w}`} />)}</div>;
  else if (needsFetch && full.isError) body = <ErrorState title={`Couldn't load this ${words.row}`} onRetry={() => void full.refetch()}>{errorMessage(full.error)}</ErrorState>;
  else if (needsFetch && !full.data?.row) body = <ErrorState title={`${capital(words.row)} not found`}>It may have been deleted since this page loaded.</ErrorState>;
  else if (current.kind === "cell") {
    const value = needsFetch ? full.data!.row![full.data!.columns.findIndex((c) => c.name === current.column.name)] : current.value;
    body = <><CellBody value={value} column={current.column} cut={current.truncated && !needsFetch} />{current.tableId && <div className="px-4 pb-4"><References relations={foreignKeys.get(current.tableId)} column={current.column.name} value={value} onOpen={open} /></div>}</>;
  } else {
    const columns = needsFetch ? full.data!.columns : (current as Extract<Inspect, { kind: "row" }>).columns;
    const row = needsFetch ? full.data!.row! : (current as Extract<Inspect, { kind: "row" }>).row;
    const fks = foreignKeys.get(current.tableId);
    body = (
      <>
        {current.kind === "reference" && (
          <div className="border-b border-line px-4 py-2.5">
            <Button asChild size="sm"><Link href={tableHref(connectionId, current.tableId, { f: JSON.stringify(Object.entries(current.key).map(([column, value]) => ({ column, op: "eq", value }))) })} onClick={() => onChange([])}>Open in {current.tableId} <ArrowUpRight /></Link></Button>
          </div>
        )}
        <dl className="divide-y divide-line">
          {columns.map((c, i) => {
            const relation = fks?.get(c.name);
            const target = relation && row[i] !== null && !/^\[/.test(row[i]!) ? referenceOf(relation, columns, row) : null;
            return (
              <div key={c.name} className="group px-4 py-2.5">
                <dt className="flex items-center gap-1.5 text-xs text-ink-3">
                  {table?.primaryKey.includes(c.name) ? <KeyRound className="size-3.5 text-copper" aria-label="Primary key" /> : <TypeGlyph family={c.family} />}
                  <span className="truncate font-medium text-ink-2">{c.name}</span>
                  <span className="truncate">{c.type}</span>
                  {row[i] !== null && <CopyButton value={row[i]!} label={`Copy ${c.name}`} className="ml-auto size-6 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100" />}
                </dt>
                <dd className="mt-0.5 text-sm">
                  {showsAsJson(c.family, row[i]) ? <JsonView text={row[i]} /> : <CellValue value={row[i]} family={c.family} wrap />}
                  <References relations={fks} column={c.name} value={row[i]} onOpen={open} />
                  {target && (
                    <button type="button" onClick={() => onChange([...stack, target])} className="mt-1 flex items-center gap-1 rounded text-xs text-verdigris hover:underline">
                      {relation!.target} <ArrowUpRight className="size-3" />
                    </button>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      </>
    );
  }
  return <Sheet open onOpenChange={(o) => !o && onChange([])} title={title ?? "Details"} header={header}>{body}</Sheet>;
}

function CellBody({ value, column, cut }: { value: Cell; column: ResultColumn; cut: boolean }) {
  return (
    <div className="p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className="tnum text-xs text-ink-3">{value === null ? "No value" : `${value.length.toLocaleString("en")} characters`}</span>
        {value !== null && <CopyButton value={value} label="Copy value" showLabel />}
      </div>
      {cut && <p className="mb-3 rounded-md bg-warn-soft px-3 py-2 text-xs text-ink-2">Only the first part is shown. This table has no primary key, so the full value can&apos;t be looked up.</p>}
      <div className="rounded-lg border border-line bg-canvas p-3">
        {showsAsJson(column.family, value) ? <JsonView text={value} /> : <CellValue value={value} family={column.family} wrap />}
      </div>
    </div>
  );
}
