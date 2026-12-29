"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Database, Lock, LockOpen, RefreshCw, ShieldAlert, ShieldCheck, SquareTerminal, Waypoints } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { TypeGlyph } from "@/components/db/glyphs";
import { SnapshotGate } from "@/components/db/snapshot-gate";
import { StatusDot, useConnectionState } from "@/components/db/status";
import { useTerms } from "@/components/db/terms";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/controls";
import { Badge, EmptyState, Skeleton } from "@/components/ui/feedback";
import { Tooltip } from "@/components/ui/tooltip";
import { api, errorMessage } from "@/lib/api";
import { tableHref } from "@/lib/hooks";
import { keys, useHealth, useRefreshSnapshot } from "@/lib/queries";
import { CONNECTION_STATES, isFile, type ConnectionDto } from "@/shared/connection";
import { findIssues, indexSnapshot, linkCounts, schemaColor, type Finding } from "@/shared/derive";
import { engineInfo } from "@/shared/engines";
import { formatBytes, formatCompact, formatNumber, formatRelative, plural } from "@/shared/format";
import { isView, type DatabaseSnapshot, type TypeFamily } from "@/shared/metadata";
import { capital, termsFor } from "@/shared/terms";
import { CrossSection, type Metric } from "./cross-section";

const wrap = "mx-auto w-full max-w-6xl px-4 pb-16 pt-6 md:px-8 md:pt-8";

export function OverviewPage() {
  return <SnapshotGate skeleton={<OverviewSkeleton />}>{(snapshot, connection) => <Overview snapshot={snapshot} connection={connection} />}</SnapshotGate>;
}

function OverviewSkeleton() {
  return (
    <div className={wrap}>
      <Skeleton className="h-7 w-56" /><Skeleton className="mt-2 h-4 w-80 max-w-full" />
      <Skeleton className="mt-7 h-[4.5rem]" />
      <div className="mt-10 grid grid-cols-[4.75rem_1fr] gap-x-3 gap-y-1 sm:grid-cols-[7.5rem_1fr]">
        {[96, 78, 60, 46].map((h) => <div key={h} className="contents"><Skeleton className="ml-auto mt-3 h-4 w-16" /><div style={{ height: h }}><Skeleton className="h-full" /></div></div>)}
      </div>
    </div>
  );
}

function Overview({ snapshot, connection }: { snapshot: DatabaseSnapshot; connection: ConnectionDto }) {
  const [metric, setMetric] = useState<Metric>("size");
  const refresh = useRefreshSnapshot(connection.id);
  const status = useConnectionState(connection.id);
  const health = useHealth(connection.id).data;
  const views = snapshot.tables.filter((t) => isView(t.kind)).length;
  const issues = useMemo(() => findIssues(snapshot), [snapshot]);
  const db = `/db/${connection.id}`;
  const words = termsFor(snapshot.engine), mongo = snapshot.engine === "mongodb";
  const documents = snapshot.tables.reduce((n, t) => n + (t.rowEstimate ?? 0), 0);
  const stats: [string, string, string?][] = [
    // A MongoDB connection opens one database, and there is nothing between it and its collections.
    ...(mongo ? [] : [["Schemas", formatNumber(snapshot.schemas.length)] as [string, string]]),
    [capital(words.tables), formatNumber(snapshot.tables.length - views), `${db}/tables?kind=tables`],
    ["Views", formatNumber(views), `${db}/tables?kind=views`],
    ...(mongo ? [["Documents", formatCompact(documents)] as [string, string]] : []),
    [capital(words.columns), formatNumber(snapshot.tables.reduce((n, t) => n + t.columns.length, 0))],
    ["Relationships", formatNumber(snapshot.relations.length), `${db}/relationships`],
    ["Indexes", formatNumber(snapshot.tables.reduce((n, t) => n + t.indexes.length, 0))],
    ["Size", formatBytes(snapshot.sizeBytes)],
  ];
  return (
    <div className="h-full overflow-y-auto">
      <div className={wrap}>
        <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <div className="min-w-0">
            <h1 className="break-words text-2xl font-semibold tracking-tight">{connection.isSample ? connection.name : snapshot.database}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-2">
              <span>{engineInfo(snapshot.engine).label} {snapshot.version}</span>
              <span className="flex items-center gap-1.5"><StatusDot state={status.state} />{CONNECTION_STATES[status.state].label}{status.latencyMs !== null && <span className="tnum text-ink-3">{status.latencyMs} ms</span>}</span>
              {!connection.isSample && health?.encrypted != null && <span className="flex items-center gap-1.5">{health.encrypted ? <Lock className="size-3.5 text-ok" /> : <LockOpen className="size-3.5 text-warn" />}{health.encrypted ? "Encrypted" : "Not encrypted"}</span>}
              {!connection.isSample && health?.canWrite != null && <span className="flex items-center gap-1.5">{health.canWrite ? <ShieldAlert className="size-3.5 text-warn" /> : <ShieldCheck className="size-3.5 text-ok" />}{snapshot.user} {health.canWrite ? "can write" : "is read-only"}</span>}
              {snapshot.isReplica && <Badge>Replica</Badge>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Tooltip label={`Schema read ${formatRelative(snapshot.capturedAt)}`}><Button loading={refresh.isPending} onClick={() => refresh.mutate(undefined, { onSuccess: () => toast.success("Schema refreshed"), onError: (e) => toast.error(errorMessage(e)) })}>{!refresh.isPending && <RefreshCw />} Refresh</Button></Tooltip>
            <Button asChild><Link href={`${db}/sql?new=1`}><SquareTerminal /> New query</Link></Button>
            <Button asChild variant="primary"><Link href={`${db}/relationships`}><Waypoints /> Open diagram</Link></Button>
          </div>
        </header>

        <dl className="mt-7 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4 lg:grid-cols-7">
          {stats.map(([label, value, href]) => (
            <div key={label} className="relative bg-panel px-4 py-3 last:max-sm:col-span-2 last:sm:max-lg:col-span-2 [&:has(a)]:transition-colors [&:has(a:hover)]:bg-canvas">
              <dt className="text-xs text-ink-2">{href ? <Link href={href} className="after:absolute after:inset-0">{label}</Link> : label}</dt>
              <dd className="tnum mt-0.5 text-xl font-semibold tracking-tight">{value}</dd>
            </div>
          ))}
        </dl>

        {snapshot.tables.length === 0 ? (
          <EmptyState icon={<Database />} title="This database is empty" action={<Button asChild variant="primary"><Link href={`${db}/designer`}>Design a schema</Link></Button>}>Create a {words.table}, then refresh. {mongo ? "It" : "Its layers"} will appear here.</EmptyState>
        ) : (
          <>
            <section className="mt-10">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold tracking-tight">Cross-section</h2>
                  <p className="text-sm text-ink-2">{mongo ? "Every block is a collection, drawn to scale." : "Every schema is a layer and every block is a table, drawn to scale."}</p>
                </div>
                <Segmented aria-label="Measure by" value={metric} onValueChange={setMetric} items={[{ value: "size", label: "Size" }, { value: "rows", label: capital(words.rows) }]} />
              </div>
              <CrossSection snapshot={snapshot} connectionId={connection.id} metric={metric} />
            </section>
            <div className="mt-12 grid gap-x-12 gap-y-12 lg:grid-cols-2">
              <Largest snapshot={snapshot} connectionId={connection.id} />
              <Connected snapshot={snapshot} connectionId={connection.id} />
              <Types snapshot={snapshot} />
              <Checks issues={issues} connectionId={connection.id} />
            </div>
            <Siblings snapshot={snapshot} connection={connection} />
          </>
        )}
      </div>
    </div>
  );
}

const Block = ({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) => (
  <section className="min-w-0">
    <div className="mb-3 flex items-baseline justify-between gap-4 border-b border-line pb-2"><h2 className="text-base font-semibold">{title}</h2>{aside}</div>
    {children}
  </section>
);

function Largest({ snapshot, connectionId }: { snapshot: DatabaseSnapshot; connectionId: string }) {
  const words = termsFor(snapshot.engine);
  const { schemaOrder } = indexSnapshot(snapshot);
  const top = snapshot.tables.filter((t) => t.sizeBytes).sort((a, b) => b.sizeBytes! - a.sizeBytes!).slice(0, 7);
  const max = top[0]?.sizeBytes ?? 1;
  const swatch = (label: string, share: string) => <span className="flex items-center gap-1.5"><span className="size-2 rounded-[2px]" style={{ background: `color-mix(in oklab, var(--ink-2) ${share}, var(--panel))` }} />{label}</span>;
  return (
    <Block title={`Largest ${words.tables}`} aside={<span className="flex gap-3 text-xs text-ink-2">{swatch("Data", "85%")}{swatch("Indexes", "35%")}</span>}>
      {top.length ? (
        <ul className="-mx-2">
          {top.map((t) => {
            const color = schemaColor(schemaOrder, t.schema);
            const index = Math.min(t.indexBytes ?? 0, t.sizeBytes!);
            return (
              <li key={t.id}>
                <Link href={tableHref(connectionId, t.id)} title={`Data ${formatBytes(t.sizeBytes! - index)}, indexes ${formatBytes(index)}`} className="focus-inset grid grid-cols-[minmax(0,9rem)_1fr_4.5rem] items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-hover pointer-coarse:py-3 sm:grid-cols-[minmax(0,11rem)_1fr_4.5rem]">
                  <span className="truncate">{t.name}</span>
                  <span className="flex h-3 gap-0.5" style={{ width: `${Math.max((t.sizeBytes! / max) * 100, 1.5)}%` }}>
                    <span className="min-w-px" style={{ flexGrow: t.sizeBytes! - index, background: color, borderRadius: index ? 0 : "0 4px 4px 0" }} />
                    {index > 0 && <span className="min-w-px rounded-r-[4px]" style={{ flexGrow: index, background: `color-mix(in oklab, ${color} 40%, var(--panel))` }} />}
                  </span>
                  <span className="tnum text-right text-xs text-ink-2">{formatBytes(t.sizeBytes)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : <p className="text-sm text-ink-2">Sizes aren&apos;t available for this database.</p>}
    </Block>
  );
}

function Connected({ snapshot, connectionId }: { snapshot: DatabaseSnapshot; connectionId: string }) {
  const words = termsFor(snapshot.engine);
  const { neighbours, schemaOrder, tables } = indexSnapshot(snapshot);
  const top = [...neighbours].filter(([, n]) => n.size).sort((a, b) => b[1].size - a[1].size).slice(0, 7);
  return (
    <Block title="Most connected" aside={<span className="text-xs text-ink-2">{capital(words.links)} and views</span>}>
      {top.length ? (
        <ul className="-mx-2">
          {top.map(([id]) => {
            const t = tables.get(id)!;
            const links = linkCounts(snapshot, id);
            return (
              <li key={id}>
                <Link href={`/db/${connectionId}/relationships?${new URLSearchParams({ view: "focus", t: id })}`} className="focus-inset group flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-hover pointer-coarse:py-3">
                  <span className="size-2 shrink-0 rounded-[2px]" style={{ background: schemaColor(schemaOrder, t.schema) }} />
                  <span className="truncate">{t.name}</span>
                  <span className="tnum ml-auto flex shrink-0 gap-3 text-xs text-ink-2"><span>{links.in} in</span><span className="w-10 text-right">{links.out} out</span></span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : <p className="text-sm text-ink-2">No {words.links} or views connect these {words.tables}.</p>}
    </Block>
  );
}

const FAMILY_LABEL: Record<TypeFamily, string> = { text: "Text", number: "Numbers", boolean: "Booleans", datetime: "Dates and times", json: "JSON", uuid: "UUIDs", enum: "Enums", array: "Arrays", binary: "Binary", other: "Other" };

const MONGO_LABEL: Partial<typeof FAMILY_LABEL> = { json: "Objects", uuid: "IDs", array: "Lists", other: "Mixed or empty" };

function Types({ snapshot }: { snapshot: DatabaseSnapshot }) {
  const words = termsFor(snapshot.engine);
  const counts = [...Map.groupBy(snapshot.tables.flatMap((t) => t.columns), (c) => c.family)].map(([family, list]) => ({ family, n: list.length })).sort((a, b) => b.n - a.n);
  const max = counts[0]?.n ?? 1;
  return (
    <Block title={`${capital(words.column)} types`}>
      <ul className="space-y-1">
        {counts.map(({ family, n }) => (
          <li key={family} className="grid grid-cols-[minmax(0,9rem)_1fr_2.5rem] items-center gap-3 py-1 text-sm sm:grid-cols-[minmax(0,11rem)_1fr_2.5rem]">
            <span className="flex items-center gap-2 truncate"><TypeGlyph family={family} />{(snapshot.engine === "mongodb" && MONGO_LABEL[family]) || FAMILY_LABEL[family]}</span>
            <span className="h-3 rounded-r-[4px] bg-ink-3/45" style={{ width: `${Math.max((n / max) * 100, 1.5)}%` }} />
            <span className="tnum text-right text-xs text-ink-2">{formatNumber(n)}</span>
          </li>
        ))}
      </ul>
    </Block>
  );
}

function Checks({ issues, connectionId }: { issues: Finding[]; connectionId: string }) {
  const words = useTerms();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Block title="Schema checks" aside={<span className="text-xs text-ink-2">{issues.length ? plural(issues.filter((i) => i.severity === "warn").length, "thing") + " to look at" : "All clear"}</span>}>
      {issues.length ? (
        <ul className="divide-y divide-line">
          {issues.map((issue) => {
            const shown = open === issue.id ? issue.items : issue.items.slice(0, 3);
            return (
              <li key={issue.id} className="py-2.5 first:pt-0.5">
                <p className="flex items-center gap-2 text-sm font-medium">{issue.title}<Badge tone={issue.severity === "warn" ? "warn" : "neutral"} className="tnum">{issue.items.length}</Badge></p>
                <p className="mt-0.5 text-xs text-ink-2">{issue.why}</p>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
                  {shown.map((item) => <Link key={item.label} href={tableHref(connectionId, item.tableId, { tab: "indexes" })} className="break-all font-mono text-xs text-verdigris hover:underline pointer-coarse:py-2">{item.label}</Link>)}
                  {issue.items.length > 3 && <button type="button" onClick={() => setOpen(open === issue.id ? null : issue.id)} className="text-xs text-ink-2 hover:text-ink hover:underline pointer-coarse:py-2">{open === issue.id ? "Show fewer" : `${issue.items.length - 3} more`}</button>}
                </div>
              </li>
            );
          })}
        </ul>
      ) : <p className="flex items-center gap-2 text-sm text-ink-2"><ShieldCheck className="size-4 text-ok" /> {words.query === "SQL" ? "Every table has a primary key and every foreign key has an index." : "Every reference has an index."}</p>}
    </Block>
  );
}

function Siblings({ snapshot, connection }: { snapshot: DatabaseSnapshot; connection: ConnectionDto }) {
  const router = useRouter();
  const client = useQueryClient();
  const others = snapshot.siblings.filter((s) => !s.current);
  const open = useMutation({
    mutationFn: (database: string) => api<ConnectionDto>(`/connections/${connection.id}/clone`, { body: { database } }),
    onSuccess: async (next) => { await client.invalidateQueries({ queryKey: keys.connections }); router.push(`/db/${next.id}/overview`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!others.length || connection.isSample) return null;
  return (
    <div className="mt-12">
      <Block title={isFile(connection.engine) ? "Other files in this folder" : "Other databases on this server"}>
        <ul className="grid gap-x-12 lg:grid-cols-2">
          {others.map((s) => (
            <li key={s.name}>
              <button type="button" disabled={open.isPending} onClick={() => open.mutate(s.name)} className="focus-inset group -mx-2 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm hover:bg-hover disabled:opacity-60">
                <Database className="size-4 text-ink-3" /><span className="truncate">{s.name}</span><span className="tnum ml-auto text-xs text-ink-2">{s.sizeBytes !== null && formatBytes(s.sizeBytes)}</span><ArrowRight className="size-3.5 text-ink-3 transition-transform group-hover:translate-x-0.5" />
              </button>
            </li>
          ))}
        </ul>
      </Block>
    </div>
  );
}
