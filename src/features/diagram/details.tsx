"use client";
import { ArrowUpRight, EyeOff, Focus, KeyRound, Table2, X } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { KindGlyph, kindLabel, TypeGlyph } from "@/components/db/glyphs";
import { Button } from "@/components/ui/button";
import { Badge, CopyButton } from "@/components/ui/feedback";
import { tableHref } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { indexSnapshot, schemaColor } from "@/shared/derive";
import { formatBytes, formatCompact, formatNumber, plural, shortType } from "@/shared/format";
import type { DatabaseSnapshot, RelationMeta, TableMeta } from "@/shared/metadata";
import { shellLookup } from "@/shared/mongo/print";
import { dialectOf, qualified, quoteIdent } from "@/shared/sql";
import { capital, termsFor } from "@/shared/terms";
import { useDiagram, type Picked } from "@/stores/diagram";

type Common = { snapshot: DatabaseSnapshot; connectionId: string; onCenter: (id: string) => void; onFocus: (id: string) => void; onHide?: (id: string) => void };

export function Details({ picked, ...common }: Common & { picked: NonNullable<Picked> }) {
  const index = indexSnapshot(common.snapshot);
  if (picked.type === "table") {
    const table = index.tables.get(picked.id);
    return table ? <TableDetails table={table} {...common} /> : null;
  }
  if (picked.type === "schema") return <SchemaDetails name={picked.id} {...common} />;
  const relation = common.snapshot.relations.find((r) => r.id === picked.id);
  return relation ? <RelationDetails relation={relation} {...common} /> : null;
}

function Head({ children, sub, color }: { children: ReactNode; sub: ReactNode; color?: string }) {
  const pick = useDiagram((s) => s.pick);
  return (
    <header className="flex items-start gap-2.5 border-b border-line px-4 py-3">
      {color && <span className="mt-1.5 size-2.5 shrink-0 rounded-[3px]" style={{ background: color }} />}
      <div className="min-w-0 flex-1">
        <h2 className="break-words text-base font-semibold">{children}</h2>
        <p className="text-xs text-ink-2">{sub}</p>
      </div>
      <Button variant="ghost" size="icon-sm" className="-mr-1.5 -mt-0.5" aria-label="Close details" onClick={() => pick(null)}><X /></Button>
    </header>
  );
}
const Section = ({ title, children }: { title: string; children: ReactNode }) => <section className="border-b border-line px-4 py-3 last:border-0"><h3 className="mb-1.5 text-xs font-medium text-ink-3">{title}</h3>{children}</section>;

function TableDetails({ table, snapshot, connectionId, onCenter, onFocus, onHide }: Common & { table: TableMeta }) {
  const pick = useDiagram((s) => s.pick);
  const { outgoing, incoming, schemaOrder, foreignKeys, tables } = indexSnapshot(snapshot);
  const out = outgoing.get(table.id) ?? [];
  const inn = incoming.get(table.id) ?? [];
  const reads = snapshot.dependencies.filter((d) => d.source === table.id).map((d) => d.target);
  const words = termsFor(snapshot.engine);
  const readBy = snapshot.dependencies.filter((d) => d.target === table.id).map((d) => d.source);
  // A link table joins two others many to many, so show who is on the far side.
  const manyToMany = inn.flatMap((r) => {
    const link = tables.get(r.source);
    if (!link?.junction) return [];
    return (outgoing.get(link.id) ?? []).filter((o) => o.id !== r.id && link.primaryKey.some((c) => o.sourceColumns.includes(c))).map((o) => ({ link, other: o.target }));
  });
  const go = (id: string) => { pick({ type: "table", id }); onCenter(id); };
  const relation = (r: RelationMeta, other: string, via: string) => (
    <li key={r.id}>
      <button type="button" onClick={() => pick({ type: "relation", id: r.id })} className="focus-inset -mx-2 flex w-[calc(100%+1rem)] items-baseline gap-2 rounded-md px-2 py-1 text-left hover:bg-hover pointer-coarse:py-2.5">
        <span className="truncate text-sm font-medium">{other}</span>
        <span className="ml-auto shrink-0 truncate font-mono text-2xs text-ink-3">{via}</span>
      </button>
    </li>
  );
  const names = (ids: string[]) => <ul>{ids.map((id) => <li key={id}><button type="button" onClick={() => go(id)} className="focus-inset -mx-2 w-[calc(100%+1rem)] truncate rounded-md px-2 py-1 text-left text-sm font-medium hover:bg-hover pointer-coarse:py-2.5">{id}</button></li>)}</ul>;
  return (
    <>
      <Head color={schemaColor(schemaOrder, table.schema)} sub={[kindLabel(table.kind, snapshot.engine), table.rowEstimate !== null && `~${formatCompact(table.rowEstimate)} ${words.rows}`, table.sizeBytes !== null && formatBytes(table.sizeBytes)].filter(Boolean).join(", ")}>
        <span className="font-normal text-ink-3">{table.schema}.</span>{table.name}
      </Head>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-wrap gap-1.5 border-b border-line px-4 py-3">
          <Button asChild size="sm" variant="primary"><Link href={tableHref(connectionId, table.id)}><Table2 /> Open {words.rows === "rows" ? "records" : words.rows}</Link></Button>
          <Button size="sm" onClick={() => onFocus(table.id)}><Focus /> Focus</Button>
          {onHide && <Button size="sm" onClick={() => onHide(table.id)}><EyeOff /> Hide</Button>}
        </div>
        {table.comment && <p className="border-b border-line px-4 py-3 text-sm text-ink-2">{table.comment}</p>}
        {table.junction && <p className="border-b border-line px-4 py-3 text-sm text-ink-2">Link table. It joins {out.map((r) => r.target).join(" and ")} many to many.</p>}
        {out.length > 0 && <Section title="Points to"><ul>{out.map((r) => relation(r, r.target, r.sourceColumns.join(", ")))}</ul></Section>}
        {inn.length > 0 && <Section title="Referenced by"><ul>{inn.map((r) => relation(r, r.source, r.sourceColumns.join(", ")))}</ul></Section>}
        {manyToMany.length > 0 && (
          <Section title="Many to many">
            <ul>{manyToMany.map(({ link, other }) => <li key={link.id + other}><button type="button" onClick={() => go(other)} className="focus-inset -mx-2 flex w-[calc(100%+1rem)] items-baseline gap-2 rounded-md px-2 py-1 text-left hover:bg-hover pointer-coarse:py-2.5"><span className="truncate text-sm font-medium">{other}</span><span className="ml-auto shrink-0 text-2xs text-ink-3">via {link.name}</span></button></li>)}</ul>
          </Section>
        )}
        {reads.length > 0 && <Section title="Reads from">{names(reads)}</Section>}
        {readBy.length > 0 && <Section title="Read by views">{names(readBy)}</Section>}
        {!out.length && !inn.length && !reads.length && !readBy.length && <p className="border-b border-line px-4 py-3 text-sm text-ink-2">Nothing connects to this {words.table}.</p>}
        <Section title={plural(table.columns.length, words.column)}>
          <ul>
            {table.columns.map((c) => {
              const primary = table.primaryKey.includes(c.name);
              const foreign = foreignKeys.get(table.id)?.has(c.name);
              return (
                <li key={c.name} className="flex h-6 items-center gap-2 text-xs">
                  {primary ? <KeyRound aria-label="Primary key" className="size-3.5 shrink-0 text-copper" /> : foreign ? <ArrowUpRight aria-label={capital(words.link)} className="size-3.5 shrink-0 text-verdigris" /> : <TypeGlyph family={c.family} />}
                  <span className={cn("truncate", (primary || foreign) && "font-medium")} title={c.comment ?? undefined}>{c.name}</span>
                  <span className="ml-auto max-w-[60%] shrink-0 truncate pl-2 font-mono text-2xs text-ink-3">{shortType(c.type)}{c.nullable && "?"}</span>
                </li>
              );
            })}
          </ul>
        </Section>
      </div>
    </>
  );
}

/** A query that puts both sides together, in the language of the database. */
const joinSql = (snapshot: DatabaseSnapshot, r: RelationMeta) => {
  const { tables } = indexSnapshot(snapshot);
  const source = tables.get(r.source)!, target = tables.get(r.target)!;
  const dialect = dialectOf(snapshot.engine);
  if (dialect === "mongo") return shellLookup(source.name, r.sourceColumns[0], target.name, r.targetColumns[0], source.columns.map((c) => c.name));
  const on = r.sourceColumns.map((c, i) => `s.${quoteIdent(c, dialect)} = t.${quoteIdent(r.targetColumns[i], dialect)}`).join(" AND ");
  return `SELECT *\nFROM ${qualified(source.schema, source.name, dialect)} AS s\n${r.optional ? "LEFT JOIN" : "JOIN"} ${qualified(target.schema, target.name, dialect)} AS t ON ${on}\nLIMIT 100;`;
};

function RelationDetails({ relation: r, snapshot, connectionId, onCenter }: Common & { relation: RelationMeta }) {
  const pick = useDiagram((s) => s.pick);
  const { tables, schemaOrder } = indexSnapshot(snapshot);
  const source = tables.get(r.source)!, target = tables.get(r.target)!;
  const side = (label: string, table: TableMeta, columns: string[]) => (
    <button type="button" onClick={() => { pick({ type: "table", id: table.id }); onCenter(table.id); }} className="focus-inset -mx-2 block w-[calc(100%+1rem)] rounded-md px-2 py-1.5 text-left hover:bg-hover">
      <span className="block text-xs text-ink-3">{label}</span>
      <span className="flex items-center gap-2 text-sm font-medium"><span className="size-2 rounded-[2px]" style={{ background: schemaColor(schemaOrder, table.schema) }} />{table.id}</span>
      <span className="block break-words pl-4 font-mono text-xs text-ink-2">{columns.join(", ")}</span>
    </button>
  );
  const fact = (label: string, value: ReactNode) => <div className="flex items-baseline justify-between gap-4 py-1 text-sm"><dt className="text-ink-2">{label}</dt><dd className="min-w-0 break-words text-right">{value}</dd></div>;
  const action = (a: string) => a.charAt(0) + a.slice(1).toLowerCase();
  const sql = joinSql(snapshot, r);
  const words = termsFor(snapshot.engine), many = r.cardinality === "many-to-many", { found } = r;
  const back = r.cardinality === "one-to-one" ? "At most one can point to the same" : "Any number can point to the same";
  return (
    <>
      <Head sub={many ? "Many to many" : r.cardinality === "one-to-one" ? "One to one" : "Many to one"}>{source.name} <span className="font-normal text-verdigris">→</span> {target.name}</Head>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <p className="border-b border-line px-4 py-3 text-sm text-ink-2">
          Each <b className="font-medium text-ink">{source.name}</b> {words.row} {r.optional ? "may point" : "points"} to {many ? "any number of" : "one"} <b className="font-medium text-ink">{target.name}</b> {many ? words.rows : words.row}. {back} {words.row}.
        </p>
        <div className="border-b border-line px-4 py-2">
          {side("Source", source, r.sourceColumns)}
          {side("Target", target, r.targetColumns)}
        </div>
        <Section title={found ? "Found in the data" : "Constraint"}>
          {found && <p className="mb-1.5 text-xs text-ink-2">MongoDB doesn’t declare references. The app looked up {plural(found.checked, "id")} from {source.name}, and {found.matched === found.checked ? (found.checked === 1 ? "it exists" : "all of them exist") : `${formatNumber(found.matched)} of them exist`} in {target.name}.</p>}
          <dl>
            {!found && <>
              {fact("Name", <span className="font-mono text-xs">{r.name}</span>)}
              {fact("On delete", action(r.onDelete))}
              {fact("On update", action(r.onUpdate))}
            </>}
            {fact("Required", r.optional ? (found ? "No, may be missing" : "No, may be NULL") : "Yes")}
            {fact("Index on source", r.indexed ? "Yes" : <Badge tone="warn">Missing</Badge>)}
          </dl>
          {!r.indexed && <p className="mt-1.5 text-xs text-ink-2">{found ? <>Finding the {source.name} that belong to a {words.row} in {target.name} reads the whole collection.</> : <>Deleting a {target.name} row scans all of {source.name}.</>} An index on {r.sourceColumns.join(", ")} avoids that.</p>}
        </Section>
        <Section title={found ? "Both together" : "Join"}>
          <div className="relative">
            <pre className="overflow-x-auto rounded-md bg-sunken p-3 pr-9 font-mono text-2xs leading-4.5 text-ink-2">{sql}</pre>
            <CopyButton value={sql} label={found ? "Copy query" : "Copy join"} className="absolute right-1 top-1" />
          </div>
          <Button asChild size="sm" className="mt-2"><Link href={`/db/${connectionId}/sql?${new URLSearchParams({ new: "1", sql })}`}>Open in {found ? "" : "SQL "}Playground</Link></Button>
        </Section>
      </div>
    </>
  );
}

function SchemaDetails({ name, snapshot, connectionId }: Common & { name: string }) {
  const words = termsFor(snapshot.engine);
  const { schemaOrder, tables } = indexSnapshot(snapshot);
  const list = snapshot.tables.filter((t) => t.schema === name);
  const links = snapshot.relations.filter((r) => {
    const a = tables.get(r.source)?.schema, b = tables.get(r.target)?.schema;
    return a !== b && (a === name || b === name);
  });
  const comment = snapshot.schemas.find((s) => s.name === name)?.comment;
  return (
    <>
      <Head color={schemaColor(schemaOrder, name)} sub={`${plural(list.length, `${words.table} or view`, `${words.tables} and views`)}, ${formatBytes(list.reduce((n, t) => n + (t.sizeBytes ?? 0), 0))}`}>{name}</Head>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {comment && <p className="border-b border-line px-4 py-3 text-sm text-ink-2">{comment}</p>}
        {links.length > 0 && <Section title={`${capital(words.links)} to other ${words.schema}s`}><ul className="flex flex-col gap-1.5 text-xs">{links.map((r) => <li key={r.id} className="break-words font-mono text-ink-2">{r.source}.{r.sourceColumns.join(", ")} <span className="text-verdigris">→</span> {r.target}</li>)}</ul></Section>}
        <Section title={`${capital(words.tables)} and views`}>
          <ul>{list.map((t) => <li key={t.id}><Link href={tableHref(connectionId, t.id)} className="focus-inset -mx-2 flex h-7 items-center gap-2 rounded-md px-2 text-sm hover:bg-hover pointer-coarse:h-10"><KindGlyph kind={t.kind} /><span className="truncate">{t.name}</span><span className="tnum ml-auto text-xs text-ink-3">{t.rowEstimate !== null && formatCompact(t.rowEstimate)}</span></Link></li>)}</ul>
        </Section>
      </div>
    </>
  );
}

