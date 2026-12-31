import { ArrowLeft, ArrowRight, Link2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CONTENT } from "@/features/docs/content";
import { docHref, groupOf, pageAt, PAGES } from "@/features/docs/pages";
import { OnThisPage, OnThisPageFold } from "@/features/docs/toc";
import { flat } from "@/features/docs/text";

type Props = PageProps<"/docs/[slug]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = pageAt((await params).slug);
  return page ? { title: page.title, description: page.about } : { title: "Page not found" };
}

function Heading({ id, title, under }: { id: string; title: ReactNode; under: boolean }) {
  const Tag = under ? "h3" : "h2";
  return (
    <Tag tabIndex={-1} className="group/heading outline-none">
      {title}
      <a href={`#${id}`} aria-label="Link to this heading" className="ml-2 inline-flex rounded-sm align-middle text-ink-3 opacity-0 transition-opacity hover:text-verdigris focus-visible:opacity-100 group-hover/heading:opacity-100"><Link2 className="size-4" aria-hidden /></a>
    </Tag>
  );
}

export default async function DocPage({ params }: Props) {
  const page = pageAt((await params).slug);
  if (!page) notFound();
  const sections = flat(CONTENT[page.slug]);
  const headings = sections.map(({ id, title, under }) => ({ id, title, under }));
  const at = PAGES.indexOf(page), before = PAGES[at - 1], after = PAGES[at + 1];
  const group = groupOf(page.slug);
  return (
    <>
      <main id="main" className="min-w-0 flex-1 pb-20 pt-9 lg:pl-12 xl:pl-16">
        <article className="docs-enter mx-auto max-w-[46rem]">
          <p className="flex items-center gap-2 text-sm font-medium text-ink-2"><span aria-hidden className="h-2.5 w-3 -skew-x-[24deg] rounded-[2px]" style={{ background: group.color }} />{group.title}</p>
          <h1 className="mt-2.5 text-balance text-[clamp(2rem,3.4vw,2.75rem)] font-semibold leading-[1.08] tracking-[-0.035em]">{page.title}</h1>
          <p className="mt-3 text-pretty text-xl leading-relaxed text-ink-2">{page.about}</p>
          <OnThisPageFold headings={headings} className="mt-7 xl:hidden" />
          {sections.map(({ id, title, under, body }) => (
            <section key={id} id={id} className={under ? "docs-section docs-section-under" : "docs-section"}>
              <Heading id={id} title={title} under={under} />
              <div className="docs-prose">{body}</div>
            </section>
          ))}
          <nav aria-label="Previous and next page" className="mt-16 grid gap-3 sm:grid-cols-2">
            {before ? <Link href={docHref(before.slug)} className="group rounded-lg border border-line-strong px-4 py-3.5 transition-colors hover:border-ink-3 hover:bg-hover"><span className="flex items-center gap-1.5 text-sm text-ink-2"><ArrowLeft aria-hidden className="size-3.5 transition-transform duration-200 group-hover:-translate-x-1" /> Previous</span><span className="mt-0.5 block text-lg font-semibold">{before.title}</span></Link> : <span className="max-sm:hidden" />}
            {after && <Link href={docHref(after.slug)} className="group rounded-lg border border-line-strong px-4 py-3.5 text-right transition-colors hover:border-ink-3 hover:bg-hover"><span className="flex items-center justify-end gap-1.5 text-sm text-ink-2">Next <ArrowRight aria-hidden className="size-3.5 transition-transform duration-200 group-hover:translate-x-1" /></span><span className="mt-0.5 block text-lg font-semibold">{after.title}</span></Link>}
          </nav>
        </article>
      </main>
      <aside className="sticky top-14 h-[calc(100dvh-3.5rem)] w-56 shrink-0 overflow-y-auto py-10 pl-8 max-xl:hidden 2xl:w-64"><OnThisPage key={page.slug} headings={headings} /></aside>
    </>
  );
}
