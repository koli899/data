"use client";
import { Ban, Braces, ChartColumn, Copy, Download, FileSpreadsheet, ShieldAlert, SquareTerminal } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useTerms } from "@/components/db/terms";
import { CellValue } from "@/components/grid/cell";
import { DataGrid, type GridColumn, type Selection } from "@/components/grid/data-grid";
import { JsonView, showsAsJson } from "@/components/grid/json-view";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/dialog";
import { Badge, CopyButton, EmptyState } from "@/components/ui/feedback";
import { Kbd } from "@/components/ui/kbd";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { copyText } from "@/lib/clipboard";
import { downloadText, safeName } from "@/lib/download";
import type { Sort } from "@/shared/browse";
import { formatDuration, formatNumber, plural } from "@/shared/format";
import { isTextPlan } from "@/shared/query";
import { toCsv, toJson, toTsv } from "@/shared/serialize";
import { EMPTY_LAYOUT, type GridLayout } from "@/stores/grid";
import type { Run } from "@/stores/sql";

export function Results({ run, name, connectionId, onCancel, onReveal }: { run: Run | undefined; name: string; connectionId: string; onCancel: () => void; onReveal: (line: number, column: number) => void }) {
  const words = useTerms();
  if (!run) return <EmptyState className="h-full py-6" icon={<SquareTerminal />} title="Results appear here"><span className="inline-flex items-center gap-1.5 pointer-coarse:hidden">Press <Kbd keys={["mod", "↵"]} /> to run the statement at the cursor.</span><span className="hidden pointer-coarse:inline">Run uses the statement at the cursor.</span></EmptyState>;
  if (run.status === "running") return <Running startedAt={run.startedAt} onCancel={onCancel} />;
  if (run.status === "failed") {
    const f = run.failure;
    if (f.code === "cancelled") return <EmptyState className="h-full py-6" icon={<Ban />} title="Query cancelled">{f.message.replace(/^Query cancelled\.\s*/, "") || "Nothing was changed."}</EmptyState>;
    return (
      <div role="alert" className="h-full overflow-auto p-4 md:p-5">
        <div className="max-w-3xl border-l-2 border-danger pl-4">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
            <span className="font-medium text-danger">{f.code === "timeout" ? "Timed out" : f.code === "write_blocked" ? "Not allowed" : f.code === "connection" ? "Connection problem" : "Query failed"}</span>
            {f.line !== null && <button type="button" onClick={() => onReveal(f.line!, f.column ?? 1)} className="rounded-sm underline decoration-line-strong underline-offset-2 hover:text-ink">Line {f.line}, column {f.column}</button>}
            {f.sqlState && <span className="font-mono text-ink-3">{f.sqlState}</span>}
          </p>
          <p className="mt-1.5 break-words text-base">{f.message}</p>
          {f.detail && <p className="mt-1 text-sm text-ink-2">{f.detail}</p>}
          {f.hint && <p className="mt-2 text-sm"><span className="font-medium">Hint:</span> <span className="text-ink-2">{f.hint}</span></p>}
          {f.code === "write_blocked" && <Button asChild size="sm" className="mt-3"><Link href={`/connections?edit=${connectionId}`}><ShieldAlert /> Connection settings</Link></Button>}
        </div>
      </div>
    );
  }
  const { result } = run;
  if (isTextPlan(result)) return <Plan rows={result.rows} ms={result.durationMs} />;
  if (!result.columns.length) {
    return <EmptyState className="h-full py-6" title={`${result.command} finished`}>{result.affected !== null && `${plural(result.affected, words.row, words.rows)} affected. `}Took {formatDuration(result.durationMs)}.</EmptyState>;
  }
  return <Rows key={run.sql + result.durationMs} run={run} name={name} connectionId={connectionId} />;
}

function Running({ startedAt, onCancel }: { startedAt: number; onCancel: () => void }) {
  const [now, setNow] = useState(startedAt);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="flex h-full flex-col">
      <div className="h-0.5 overflow-hidden bg-line" aria-hidden><div className="h-full w-1/3 bg-verdigris animate-[scan_1.1s_ease-in-out_infinite]" /></div>
      <div className="flex flex-1 items-center justify-center gap-4 text-sm text-ink-2" role="status"><span className="tnum">Running for {((now - startedAt) / 1000).toFixed(1)} s</span><Button size="sm" onClick={onCancel}>Cancel</Button></div>
    </div>
  );
}

const Bar = ({ children }: { children: ReactNode }) => <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line px-3 text-xs text-ink-2 pointer-coarse:h-12">{children}</div>;

function Plan({ rows, ms }: { rows: (string | null)[][]; ms: number }) {
  const text = rows.map((r) => r[0]).join("\n");
  return (
    <div className="flex h-full flex-col">
      <Bar><span className="font-medium text-ink">Query plan</span><span className="tnum">{formatDuration(ms)}</span><CopyButton value={text} label="Copy plan" className="ml-auto" /></Bar>
      <pre className="min-h-0 flex-1 overflow-auto p-4 font-mono text-xs leading-5">
        {text.split("\n").map((line, i) => {
          // Indentation and costs recede so the shape of the plan stands out.
          const m = /^(\s*(?:->\s*)?)(.*?)(\s*\(cost=.*|\s{2}\(returned .*)?$/.exec(line)!;
          return <div key={i}><span className="text-ink-3">{m[1]}</span><span className={/Seq Scan|Table scan|^SCAN |^COLLSCAN/.test(m[2]) ? "text-copper" : undefined}>{m[2]}</span><span className="text-ink-3">{m[3]}</span></div>;
        })}
      </pre>
    </div>
  );
}

function Rows({ run, name, connectionId }: { run: Extract<Run, { status: "done" }>; name: string; connectionId: string }) {
  const { result } = run;
  const words = useTerms();
  const [layout, setLayout] = useState<GridLayout>(EMPTY_LAYOUT);
  const [sort, setSort] = useState<Sort[]>([]);
  const [selection, setSelection] = useState<Selection>({});
  const [cell, setCell] = useState<{ row: number; column: number } | null>(null);
  // Result columns can share a name, so the position is part of the identity.
  const columns = useMemo<GridColumn[]>(() => result.columns.map((c, i) => ({ ...c, id: `${i}:${c.name}` })), [result]);
  const rows = useMemo(() => {
    const by = sort[0];
    const at = by ? result.columns.findIndex((c) => c.name === by.column) : -1;
    if (at < 0) return result.rows;
    const numeric = result.columns[at].family === "number";
    const sign = by.desc ? -1 : 1;
    return [...result.rows].sort((a, b) => {
      const x = a[at], y = b[at];
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return sign * (numeric ? Number(x) - Number(y) : x < y ? -1 : x > y ? 1 : 0);
    });
  }, [result, sort]);
  const picked = Object.keys(selection).map(Number).sort((a, b) => a - b);
  const chosen = picked.length ? picked.map((i) => rows[i]) : rows;
  const file = safeName(name);
  const copy = (text: string) => copyText(text).then(() => toast.success(`${plural(chosen.length, words.row, words.rows)} copied`), () => toast.error("The browser blocked copying"));
  const open = cell ? { column: result.columns[cell.column], value: rows[cell.row][cell.column] } : null;
  return (
    <div className="flex h-full flex-col">
      <Bar>
        <span className="tnum font-medium text-ink">{plural(rows.length, words.row, words.rows)}</span>
        {result.affected !== null && result.affected !== rows.length && <Badge>{plural(result.affected, words.row, words.rows)} affected</Badge>}
        {result.limited && <Badge tone="warn">First {formatNumber(rows.length)} only</Badge>}
        <span className="tnum">{formatDuration(result.durationMs)}</span>
        {picked.length > 0 && <button type="button" className="tnum hover:text-ink hover:underline" onClick={() => setSelection({})}>{picked.length} selected, clear</button>}
        <span className="ml-auto" />
        <Button asChild size="sm" variant="ghost" className="max-sm:hidden"><Link href={`/db/${connectionId}/charts?${new URLSearchParams({ sql: run.sql })}`}><ChartColumn /> Chart</Link></Button>
        <Menu>
          <MenuTrigger asChild><Button size="sm" variant="ghost"><Copy /> Copy</Button></MenuTrigger>
          <MenuContent align="end">
            <MenuItem onSelect={() => void copy([result.columns.map((c) => c.name).join("\t"), toTsv(chosen)].join("\n"))}><FileSpreadsheet /> For a spreadsheet</MenuItem>
            <MenuItem onSelect={() => void copy(toCsv(result.columns, chosen))}><Copy /> As CSV</MenuItem>
            <MenuItem onSelect={() => void copy(toJson(result.columns, chosen))}><Braces /> As JSON</MenuItem>
          </MenuContent>
        </Menu>
        <Menu>
          <MenuTrigger asChild><Button size="sm" variant="ghost"><Download /> Export</Button></MenuTrigger>
          <MenuContent align="end">
            <MenuItem onSelect={() => downloadText(`${file}.csv`, toCsv(result.columns, chosen), "text/csv;charset=utf-8")}><FileSpreadsheet /> CSV file</MenuItem>
            <MenuItem onSelect={() => downloadText(`${file}.json`, toJson(result.columns, chosen), "application/json")}><Braces /> JSON file</MenuItem>
          </MenuContent>
        </Menu>
      </Bar>
      <div className="min-h-0 flex-1">
        <DataGrid label="Query results" columns={columns} rows={rows} layout={layout} onLayout={setLayout} sort={sort} onSort={(column, direction) => setSort(direction ? [{ column, desc: direction === "desc" }] : [])}
          selection={selection} onSelection={setSelection} onOpenCell={(row, column) => setCell({ row, column })} empty={<EmptyState title={`No ${words.rows}`}>The query ran, and nothing matched.</EmptyState>} />
      </div>
      <Sheet open={open !== null} onOpenChange={() => setCell(null)} title={open?.column.name ?? "Value"}>
        {open && (
          <div className="p-4">
            <div className="mb-3 flex items-center justify-between"><span className="font-mono text-xs text-ink-3">{open.column.type}</span>{open.value !== null && <CopyButton value={open.value} label="Copy value" showLabel />}</div>
            {showsAsJson(open.column.family, open.value) ? <JsonView text={open.value} /> : <div className="text-sm"><CellValue value={open.value} family={open.column.family} wrap /></div>}
          </div>
        )}
      </Sheet>
    </div>
  );
}
