import { Info, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { ReactElement, ReactNode } from "react";
import { SqlCode } from "@/components/db/sql-code";
import { CopyButton } from "@/components/ui/feedback";
import { cn } from "@/lib/utils";
import { docHref, type Slug } from "./pages";

/** One heading and what is under it. The list beside the page, the links to a heading and search are made from these. */
export type Section = { id: string; title: string; body: ReactNode; more?: Omit<Section, "more">[] };

/** A link to another page of the documentation. A test checks that the page and the heading exist. */
export function Doc({ to, at, children }: { to: Slug; at?: string; children: ReactNode }) {
  return <Link href={docHref(to, at)}>{children}</Link>;
}

/** Something to copy, with its language or place above it. */
export function Code({ title, lang = "text", children }: { title: string; lang?: "sql" | "mongo" | "text"; children: string }) {
  return (
    <figure className="docs-code">
      <figcaption><span>{title}</span><CopyButton value={children} label={`Copy ${title}`} /></figcaption>
      {lang === "text" ? <pre><code>{children}</code></pre> : <SqlCode sql={children} />}
    </figure>
  );
}

export function Note({ warn, title, children }: { warn?: boolean; title: string; children: ReactNode }) {
  const Icon = warn ? TriangleAlert : Info;
  return (
    <aside className={cn("docs-note", warn ? "bg-warn-soft [&>svg]:text-warn" : "bg-verdigris-soft [&>svg]:text-verdigris")}>
      <Icon aria-hidden />
      <div><p className="font-semibold text-ink">{title}</p>{children}</div>
    </aside>
  );
}

export function Steps({ children }: { children: ReactElement<StepProps>[] }) {
  return <ol className="docs-steps">{children}</ol>;
}
type StepProps = { title: ReactNode; children?: ReactNode };
export function Step({ title, children }: StepProps) {
  return <li><p className="docs-step-title">{title}</p>{children}</li>;
}

/** A table. The first column names what the row is about. */
export function Facts({ head, rows, label }: { head: ReactNode[]; rows: ReactNode[][]; label: string }) {
  return (
    <div className="docs-table" tabIndex={0} role="region" aria-label={label}>
      <table>
        <thead><tr>{head.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
        <tbody>{rows.map((row, r) => <tr key={r}>{row.map((cell, c) => (c ? <td key={c}>{cell}</td> : <th key={c} scope="row">{cell}</th>))}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** What someone needs at hand to connect. */
export function Specs({ items }: { items: [string, ReactNode][] }) {
  return <dl className="docs-specs">{items.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}
