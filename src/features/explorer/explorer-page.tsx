"use client";
import { ArrowLeft, Compass } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { KindGlyph, kindLabel } from "@/components/db/glyphs";
import { NoRows } from "@/components/db/no-rows";
import { SnapshotGate } from "@/components/db/snapshot-gate";
import { SchemaTree } from "@/components/shell/schema-tree";
import { Button } from "@/components/ui/button";
import { Tabs } from "@/components/ui/controls";
import { EmptyState, Skeleton } from "@/components/ui/feedback";
import { tableHref, useUrlState } from "@/lib/hooks";
import { indexSnapshot, schemaColor } from "@/shared/derive";
import { formatBytes, formatCompact } from "@/shared/format";
import { isView, type DatabaseSnapshot, type TableMeta } from "@/shared/metadata";
import { capital, termsFor } from "@/shared/terms";
import { useUi } from "@/stores/ui";
import { GridSkeleton, Records } from "./records";
import { Definition, Indexes, Relations, Structure } from "./structure";

const TABS = ["records", "structure", "indexes", "relations", "definition"] as const;

export function ExplorerPage() {
  return (
    <SnapshotGate skeleton={<div className="flex h-full flex-col"><div className="flex h-12 items-center px-4"><Skeleton className="h-4 w-48" /></div><GridSkeleton /></div>}>
      {(snapshot, connection) => <Explorer snapshot={snapshot} connectionId={connection.id} rows={connection.local !== "structure"} />}
    </SnapshotGate>
  );
}

function Explorer({ snapshot, connectionId, rows }: { snapshot: DatabaseSnapshot; connectionId: string; /** False when only the structure is known. */ rows: boolean }) {
  const [params] = useUrlState();
  const id = params.get("t");
  if (!id) return <Browse snapshot={snapshot} connectionId={connectionId} />;
  const table = indexSnapshot(snapshot).tables.get(id);
  if (!table) return <EmptyState className="h-full" icon={<Compass />} title={`${id} isn't in this database`} action={<Button asChild><Link href={`/db/${connectionId}/explorer`}>Browse all {termsFor(snapshot.engine).tables}</Link></Button>}>It may have been renamed or dropped. Refresh the schema if you just created it.</EmptyState>;
  return <TableView key={`${connectionId}${id}`} snapshot={snapshot} connectionId={connectionId} table={table} rows={rows} />;
}

function TableView({ snapshot, connectionId, table, rows }: { snapshot: DatabaseSnapshot; connectionId: string; table: TableMeta; rows: boolean }) {
  const [params, setParams] = useUrlState();
  const touch = useUi((s) => s.touchTable);
  useEffect(() => touch(connectionId, table.id), [touch, connectionId, table.id]);
  const words = termsFor(snapshot.engine);
  const first = rows ? "records" : "structure";
  const tab = TABS.find((t) => t === params.get("tab")) ?? first;
  const { outgoing, incoming } = indexSnapshot(snapshot);
  const relations = (outgoing.get(table.id)?.length ?? 0) + (incoming.get(table.id)?.length ?? 0);
  return (
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-5 border-b border-line px-2 md:px-3">
        <div className="flex h-11 min-w-0 items-center gap-2">
          <Button asChild variant="ghost" size="icon-sm" className="md:hidden"><Link href={`/db/${connectionId}/explorer`} aria-label={`Back to ${words.tables}`}><ArrowLeft /></Link></Button>
          <KindGlyph kind={table.kind} className="ml-1 size-4" />
          <h1 className="min-w-0 truncate text-base"><span className="text-ink-3">{table.schema}.</span><span className="font-semibold">{table.name}</span></h1>
          <span className="tnum hidden whitespace-nowrap text-xs text-ink-3 lg:inline" title={table.comment ?? undefined}>
            {[kindLabel(table.kind, snapshot.engine), table.rowEstimate !== null && `~${formatCompact(table.rowEstimate)} ${words.rows}`, table.sizeBytes !== null && formatBytes(table.sizeBytes), table.partitions > 0 && `${table.partitions} partitions`].filter(Boolean).map((fact, i) => <span key={i}>{i > 0 && <span className="mx-1.5" aria-hidden>·</span>}{fact}</span>)}
          </span>
        </div>
        <Tabs aria-label={`${capital(words.table)} views`} className="min-w-0 max-md:-mx-2 max-md:w-[calc(100%+1rem)] max-md:border-t max-md:border-line max-md:px-2 md:ml-auto" value={tab} onValueChange={(v) => setParams({ tab: v === first ? null : v })}
          items={[{ value: "records", label: snapshot.engine === "mongodb" ? "Documents" : "Records" }, { value: "structure", label: "Structure", count: table.columns.length }, { value: "indexes", label: "Indexes", count: table.indexes.length }, { value: "relations", label: "Relationships", count: relations }, { value: "definition", label: "Definition" }]} />
      </header>
      <div className="min-h-0 flex-1">
        {tab === "records" && !rows && <NoRows />}
        {tab === "records" && rows && <Records connectionId={connectionId} snapshot={snapshot} table={table} />}
        {tab === "structure" && <Structure connectionId={connectionId} snapshot={snapshot} table={table} />}
        {tab === "indexes" && <Indexes table={table} />}
        {tab === "relations" && <Relations connectionId={connectionId} snapshot={snapshot} table={table} />}
        {tab === "definition" && <Definition connectionId={connectionId} snapshot={snapshot} table={table} />}
      </div>
    </div>
  );
}

/** No table chosen yet. Phones get the searchable tree, larger screens an index by schema. */
function Browse({ snapshot, connectionId }: { snapshot: DatabaseSnapshot; connectionId: string }) {
  const words = termsFor(snapshot.engine);
  const recents = useUi((s) => s.recentTables[connectionId]);
  const { tables, schemaOrder } = indexSnapshot(snapshot);
  const recent = (recents ?? []).flatMap((id) => tables.get(id) ?? []);
  const bySchema = Map.groupBy(snapshot.tables, (t) => t.schema);
  if (!snapshot.tables.length) return <EmptyState className="h-full" icon={<Compass />} title={`This database has no ${words.tables} yet`}>{snapshot.engine === "mongodb" ? "Create one in the Playground, or save a first document from your application. Then refresh the schema." : "Create one in the SQL Playground or with your migration tool, then refresh the schema."}</EmptyState>;
  return (
    <>
      <div className="flex h-full flex-col pt-3 md:hidden"><SchemaTree connectionId={connectionId} rowHeight={44} /></div>
      <div className="hidden h-full overflow-y-auto md:block">
        <div className="mx-auto max-w-6xl px-8 pb-16 pt-8">
          <h1 className="text-xl font-semibold tracking-tight">Database Explorer</h1>
          <p className="mt-0.5 text-sm text-ink-2">Pick a {words.table} to see its {snapshot.engine === "mongodb" ? "documents" : "records"} and structure.</p>
          {recent.length > 0 && (
            <section className="mt-6">
              <h2 className="mb-2 text-xs font-medium text-ink-3">Recently opened</h2>
              <div className="flex flex-wrap gap-1.5">{recent.map((t) => <Button key={t.id} asChild size="sm"><Link href={tableHref(connectionId, t.id)}><KindGlyph kind={t.kind} /> {t.id}</Link></Button>)}</div>
            </section>
          )}
          <div className="mt-8 columns-1 gap-10 lg:columns-2 xl:columns-3">
            {snapshot.schemas.map((schema) => (
              <section key={schema.name} className="mb-8 break-inside-avoid-column">
                <h2 className="flex items-center gap-2 border-b border-line pb-2 text-sm font-semibold"><span className="size-2.5 rounded-[3px]" style={{ background: schemaColor(schemaOrder, schema.name) }} />{schema.name}</h2>
                {schema.comment && <p className="pt-2 text-xs text-ink-2">{schema.comment}</p>}
                <ul className="mt-1.5">
                  {(bySchema.get(schema.name) ?? []).map((t) => (
                    <li key={t.id}>
                      <Link href={tableHref(connectionId, t.id)} className="focus-inset -mx-2 flex h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-hover">
                        <KindGlyph kind={t.kind} /><span className="truncate">{t.name}</span>
                        <span className="tnum ml-auto text-xs text-ink-3">{t.rowEstimate !== null ? formatCompact(t.rowEstimate) : isView(t.kind) ? "View" : ""}</span>
                      </Link>
                    </li>
                  ))}
                  {!bySchema.get(schema.name) && <li className="py-1.5 text-xs text-ink-3">No {words.tables}</li>}
                </ul>
              </section>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
