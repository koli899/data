"use client";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, KeyRound, Waypoints } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { TypeGlyph } from "@/components/db/glyphs";
import { SqlCode } from "@/components/db/sql-code";
import { useTerms } from "@/components/db/terms";
import { Button } from "@/components/ui/button";
import { Badge, CopyButton, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { api, errorMessage } from "@/lib/api";
import { tableHref } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { tableDdl } from "@/shared/ddl";
import { dialectOf } from "@/shared/sql";
import { indexSnapshot } from "@/shared/derive";
import { formatBytes, formatNumber, typeName } from "@/shared/format";
import { isView, type ColumnMeta, type DatabaseSnapshot, type RelationMeta, type TableMeta } from "@/shared/metadata";
import { capital } from "@/shared/terms";

const Scroll = ({ children }: { children: ReactNode }) => <div className="h-full overflow-auto">{children}</div>;
const Th = ({ children, className }: { children?: ReactNode; className?: string }) => <th scope="col" className={cn("sticky top-0 z-10 h-9 whitespace-nowrap border-b border-line-strong bg-canvas px-4 text-left text-xs font-medium text-ink-2", className)}>{children}</th>;
const Td = ({ children, className }: { children?: ReactNode; className?: string }) => <td className={cn("border-b border-line/70 px-4 py-2 align-top", className)}>{children}</td>;

/** How many of the sampled documents have the field. Nothing in MongoDB says so, unless there's a rule. */
function Presence({ column: c }: { column: ColumnMeta }) {
  const share = c.seen === undefined ? null : c.seen >= 1 ? "All" : c.seen > 0 && c.seen < 0.01 ? "<1%" : `${Math.round(c.seen * 100)}%`;
  return <span className="flex items-center gap-2"><span className={cn("tnum", c.seen !== undefined && c.seen < 1 ? "text-ink-2" : "text-ink-3")}>{share ?? "–"}</span>{!c.nullable && c.name !== "_id" && c.position > 0 && c.seen === undefined && <Badge>Required</Badge>}</span>;
}
/** address.city sits below address, with only its own name standing out. */
function FieldName({ name }: { name: string }) {
  const at = name.lastIndexOf(".") + 1;
  return <span className="min-w-0 break-words" style={{ paddingLeft: `${(name.split(".").length - 1) * 0.875}rem` }}><span className="font-normal text-ink-3">{name.slice(0, at)}</span>{name.slice(at)}</span>;
}

export function Structure({ connectionId, snapshot, table }: { connectionId: string; snapshot: DatabaseSnapshot; table: TableMeta }) {
  const fks = indexSnapshot(snapshot).foreignKeys.get(table.id);
  const words = useTerms(), mongo = snapshot.engine === "mongodb";
  return (
    <Scroll>
      {mongo && <p className="sticky left-0 border-b border-line px-4 py-2 text-xs text-ink-2">{table.columns.some((c) => c.seen !== undefined) ? "MongoDB doesn't fix a structure, so this comes from a sample of the documents and from the collection's own rules." : "There are no documents to learn a structure from yet."}</p>}
      <table className="w-full min-w-[46rem] border-separate border-spacing-0 text-sm">
        <thead><tr><Th className="w-10 pr-0 text-right">#</Th><Th>{capital(words.column)}</Th><Th>Type</Th>{mongo ? <Th>In documents</Th> : <><Th>Nullable</Th><Th>Default</Th></>}<Th>Keys and indexes</Th></tr></thead>
        <tbody>
          {table.columns.map((c) => {
            const fk = fks?.get(c.name);
            const unique = table.indexes.some((i) => i.unique && !i.primary && i.columns.length === 1 && i.columns[0] === c.name);
            const indexes = table.indexes.filter((i) => !i.primary && i.columns.includes(c.name));
            return (
              <tr key={c.name} className="hover:bg-hover">
                <Td className="tnum pr-0 text-right text-xs leading-5 text-ink-3">{c.position}</Td>
                <Td>
                  <span className="flex items-center gap-2 font-medium"><TypeGlyph family={c.family} />{mongo ? <FieldName name={c.name} /> : c.name}</span>
                  {c.comment && <span className="mt-0.5 block max-w-md pl-5.5 text-xs text-ink-2">{c.comment}</span>}
                </Td>
                <Td className="font-mono text-xs leading-5 text-ink-2">{c.enumValues ? typeName(c.type) : c.type}{c.enumValues && <span className="mt-0.5 block max-w-xs font-sans text-xs text-ink-3">{c.enumValues.join(", ")}</span>}</Td>
                {mongo ? <Td className="text-xs leading-5"><Presence column={c} /></Td> : (<>
                <Td className={cn("text-xs leading-5", c.nullable ? "text-ink-2" : "text-ink-3")}>{c.nullable ? "Yes" : "No"}</Td>
                <Td className="max-w-56 break-words font-mono text-xs leading-5 text-ink-2">{c.default ?? (c.identity ? <span className="font-sans text-ink-3">{{ postgres: "Identity", mysql: "Auto increment", sqlite: "Automatic", mongo: "Automatic" }[dialectOf(snapshot.engine)]}</span> : c.generated ? <span className="font-sans text-ink-3">Generated, {c.generated}</span> : <span className="text-ink-3">–</span>)}</Td>
                </>)}
                <Td>
                  <span className="flex flex-wrap gap-1.5">
                    {table.primaryKey.includes(c.name) && <Badge tone="copper"><KeyRound /> Primary key</Badge>}
                    {fk && <Link href={tableHref(connectionId, fk.target, { tab: "structure" })} className="rounded-sm"><Badge tone="verdigris" className="hover:underline">{fk.target} <ArrowRight /></Badge></Link>}
                    {unique && <Badge>Unique</Badge>}
                    {indexes.map((i) => !(unique && i.unique && i.columns.length === 1) && <Badge key={i.name}>{i.method}{i.columns.length > 1 ? `, ${i.columns.indexOf(c.name) + 1} of ${i.columns.length}` : ""}</Badge>)}
                  </span>
                </Td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Scroll>
  );
}

export function Indexes({ table }: { table: TableMeta }) {
  const words = useTerms();
  const constraints = table.constraints.filter((c) => c.type !== "foreign");
  if (!table.indexes.length && !constraints.length) return <EmptyState title="No indexes or constraints">{isView(table.kind) ? `Views read from other ${words.tables}, so they have none of their own.` : `Every lookup on this ${words.table} scans all of its ${words.rows}.`}</EmptyState>;
  // MySQL keeps these two where only administrators can read them, and SQLite doesn't count scans.
  const sizes = table.indexes.some((i) => i.sizeBytes !== null), scans = table.indexes.some((i) => i.scans !== null);
  return (
    <Scroll>
      {table.indexes.length > 0 && (
        <table className="w-full min-w-[46rem] border-separate border-spacing-0 text-sm">
          <thead><tr><Th>Index</Th><Th>{capital(words.columns)}</Th><Th>Kind</Th>{sizes && <Th className="text-right">Size</Th>}{scans && <Th className="text-right">Scans</Th>}</tr></thead>
          <tbody>
            {table.indexes.map((i) => (
              <tr key={i.name} className="hover:bg-hover">
                <Td className="font-medium">{i.name}{i.predicate && <span className="mt-0.5 block font-mono text-xs font-normal text-ink-3">where {i.predicate}</span>}</Td>
                <Td className="font-mono text-xs leading-5 text-ink-2">{i.columns.join(", ")}</Td>
                <Td><span className="flex flex-wrap gap-1.5"><Badge tone={i.primary ? "copper" : "neutral"}>{i.primary ? "Primary key" : i.unique ? "Unique" : i.method}</Badge>{!i.valid && <Badge tone="danger">Invalid</Badge>}</span></Td>
                {sizes && <Td className="tnum text-right text-ink-2">{formatBytes(i.sizeBytes)}</Td>}{scans && <Td className="tnum text-right text-ink-2">{i.scans === null ? "–" : formatNumber(i.scans)}</Td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {constraints.length > 0 && (
        <table className="mt-6 w-full min-w-[46rem] border-separate border-spacing-0 text-sm">
          <thead><tr><Th className="border-t border-t-line">Constraint</Th><Th className="border-t border-t-line">Kind</Th><Th className="border-t border-t-line">Definition</Th></tr></thead>
          <tbody>
            {constraints.map((c) => (
              <tr key={c.name} className="hover:bg-hover">
                <Td className="font-medium">{c.name}</Td>
                <Td><Badge tone={c.type === "primary" ? "copper" : "neutral"}>{{ primary: "Primary key", unique: "Unique", check: "Check", exclude: "Exclusion", foreign: "Foreign key" }[c.type]}</Badge></Td>
                <Td className="whitespace-pre-wrap font-mono text-xs leading-5 text-ink-2">{c.definition}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Scroll>
  );
}

export const relationSummary = (r: RelationMeta) => (r.cardinality === "one-to-one" ? "One to one" : r.cardinality === "many-to-many" ? "Many to many" : "Many to one");

export function Relations({ connectionId, snapshot, table }: { connectionId: string; snapshot: DatabaseSnapshot; table: TableMeta }) {
  const words = useTerms(), mongo = snapshot.engine === "mongodb";
  const { outgoing, incoming } = indexSnapshot(snapshot);
  const out = outgoing.get(table.id) ?? [];
  const inn = incoming.get(table.id) ?? [];
  const reads = snapshot.dependencies.filter((d) => d.source === table.id).map((d) => d.target);
  const readBy = snapshot.dependencies.filter((d) => d.target === table.id).map((d) => d.source);
  if (!out.length && !inn.length && !reads.length && !readBy.length) return <EmptyState icon={<Waypoints />} title={`Nothing connects to this ${words.table}`}>{mongo ? "No field was found that holds an id from here or points elsewhere, and no view reads it." : "No foreign key points to it or from it, and no view reads it."}</EmptyState>;
  const list = (title: string, items: RelationMeta[], other: (r: RelationMeta) => string) => items.length > 0 && (
    <section>
      <h2 className="mb-2 text-sm font-medium">{title}</h2>
      <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
        {items.map((r) => (
          <li key={r.id}>
            <Link href={tableHref(connectionId, other(r), { tab: "relations" })} className="focus-inset flex flex-wrap items-center gap-x-4 gap-y-1 px-3.5 py-2.5 hover:bg-hover">
              <span className="min-w-0 flex-1 font-mono text-xs">
                <span className="text-ink-2">{r.source}</span>.<span className="text-ink">{r.sourceColumns.join(", ")}</span>
                <span className="text-verdigris"> → </span>
                <span className="text-ink-2">{r.target}</span>.<span className="text-ink">{r.targetColumns.join(", ")}</span>
              </span>
              <span className="flex flex-wrap gap-1.5"><Badge tone="verdigris">{relationSummary(r)}</Badge>{r.optional && <Badge>Optional</Badge>}{!r.indexed && <Badge tone="warn">No index</Badge>}{r.found && r.found.matched < r.found.checked && <Badge tone="warn">{r.found.matched} of {r.found.checked} ids exist</Badge>}{r.onDelete !== "NO ACTION" && <Badge>On delete {r.onDelete.toLowerCase()}</Badge>}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
  const names = (title: string, ids: string[]) => ids.length > 0 && (
    <section>
      <h2 className="mb-2 text-sm font-medium">{title}</h2>
      <div className="flex flex-wrap gap-1.5">{ids.map((id) => <Button key={id} asChild size="sm"><Link href={tableHref(connectionId, id)}>{id}</Link></Button>)}</div>
    </section>
  );
  return (
    <Scroll>
      <div className="flex max-w-4xl flex-col gap-7 p-4 md:p-6">
        <div><Button asChild size="sm"><Link href={`/db/${connectionId}/relationships?${new URLSearchParams({ view: "focus", t: table.id })}`}><Waypoints /> See it as a diagram</Link></Button></div>
        {mongo && (out.length > 0 || inn.length > 0) && <p className="-mb-2 max-w-prose text-sm text-ink-2">MongoDB doesn&apos;t declare references. These were found by looking up sampled ids in the other collections.</p>}
        {list("Points to", out, (r) => r.target)}
        {list("Referenced by", inn, (r) => r.source)}
        {names("Reads from", reads)}
        {names("Read by views", readBy)}
      </div>
    </Scroll>
  );
}

export function Definition({ connectionId, snapshot, table }: { connectionId: string; snapshot: DatabaseSnapshot; table: TableMeta }) {
  const view = isView(table.kind);
  // MySQL can print a table exactly, and SQLite keeps the statement itself. Postgres can do neither, so there it's rebuilt from metadata.
  const asked = view || dialectOf(snapshot.engine) !== "postgres";
  const query = useQuery({
    queryKey: ["definition", connectionId, table.id],
    queryFn: () => api<{ sql: string | null }>(`/connections/${connectionId}/definition?${new URLSearchParams({ schema: table.schema, table: table.name })}`),
    enabled: asked,
  });
  if (asked && query.isPending) return <div className="space-y-3 p-6">{["w-1/2", "w-2/3", "w-1/3", "w-3/5"].map((w) => <Skeleton key={w} className={cn("h-3.5", w)} />)}</div>;
  if (query.isError) return <ErrorState title="The definition couldn't be loaded" onRetry={() => void query.refetch()}>{errorMessage(query.error)}</ErrorState>;
  const sql = asked ? (query.data?.sql ?? "") : tableDdl(table);
  return (
    <Scroll>
      <div className="flex items-center justify-between border-b border-line px-4 py-1.5">
        <p className="text-xs text-ink-2">{view ? "The query behind this view" : asked ? (snapshot.engine === "mongodb" ? "Written from the collection's options and indexes" : snapshot.engine === "sqlite" ? "As it was written" : "As the database prints it") : "Rebuilt from the database's metadata"}</p>
        <CopyButton value={sql} showLabel label={snapshot.engine === "mongodb" ? "Copy script" : "Copy SQL"} />
      </div>
      <SqlCode sql={sql} className="p-4 md:p-6" />
    </Scroll>
  );
}
