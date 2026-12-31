import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/feedback";
import { DocsMap } from "@/features/docs/map";
import { docHref, ENGINE_PAGE, type Slug } from "@/features/docs/pages";
import { SearchButton } from "@/features/docs/search-dialog";
import { BRAND } from "@/shared/brand";
import { ENGINES } from "@/shared/engines";

export const metadata: Metadata = { title: { absolute: `${BRAND.name} documentation` }, description: `How to connect each database, what every page of ${BRAND.name} does, and how to run your own copy.` };

const TASKS: { text: string; to: Slug; at?: string }[] = [
  { text: "Try it without a database", to: "quick-start", at: "sample" },
  { text: "Open a database on my own computer", to: "local-databases" },
  { text: "Start the helper with Python, Java or another language", to: "helper-commands" },
  { text: "Fix a connection that fails", to: "troubleshooting", at: "messages" },
  { text: "Make a user that can only read", to: "security", at: "read-only-users" },
  { text: "Let a connection make changes", to: "reading-and-writing", at: "turn-on" },
  { text: "Put it on my own server", to: "self-hosting" },
];

const title = "text-balance text-[clamp(1.6rem,2.6vw,2.15rem)] font-semibold leading-tight tracking-[-0.025em]";
const wrap = "mx-auto max-w-7xl px-5 md:px-8 2xl:max-w-[92rem]";

export default function DocsHome() {
  return (
    <main id="main">
      <div className={`${wrap} grid gap-x-16 gap-y-7 pb-10 pt-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:items-end lg:pb-12 lg:pt-20`}>
        <div className="rise">
          <h1 className="text-balance text-[clamp(2.3rem,4.6vw,3.75rem)] font-semibold leading-[1.02] tracking-[-0.04em]">{BRAND.name} documentation</h1>
          <p className="mt-4 max-w-[50ch] text-pretty text-lg text-ink-2 md:text-xl md:leading-relaxed">How to connect each database, what every page does, and how to run your own copy.</p>
        </div>
        <div className="rise space-y-3 [animation-delay:80ms]">
          <SearchButton large />
          <Button asChild variant="primary" size="lg" className="w-full"><Link href="/docs/quick-start">Start with the quick start <ArrowRight /></Link></Button>
        </div>
      </div>
      <DocsMap />
      <div className={`${wrap} grid grid-cols-1 gap-x-20 gap-y-14 py-16 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:py-20`}>
        <section aria-labelledby="databases-title">
          <h2 id="databases-title" className={title}>Connect your database</h2>
          <ul className="mt-6 border-b border-line-strong">
            {ENGINES.filter((e) => e.available).map((e) => (
              <li key={e.id} className="group relative flex min-h-16 items-center gap-x-4 border-t border-line-strong py-3">
                <div className="min-w-0 flex-1 sm:grid sm:grid-cols-[8rem_minmax(0,1fr)] sm:items-center sm:gap-x-4">
                  <Link href={docHref(ENGINE_PAGE[e.id]!)} className="flex items-center gap-1.5 rounded-sm text-lg font-semibold after:absolute after:inset-0">{e.label}<ArrowRight aria-hidden className="size-4 text-verdigris opacity-0 transition-[opacity,translate] duration-200 -translate-x-1 group-hover:translate-x-0 group-hover:opacity-100" /></Link>
                  <code className="block truncate text-sm text-ink-2">{e.example}</code>
                </div>
                <CopyButton value={e.example} label={`Copy the ${e.label} example`} className="relative" />
              </li>
            ))}
          </ul>
          <p className="mt-4 text-base text-ink-2">Not sure which one you have? <Link href="/docs/databases" className="font-medium text-ink underline decoration-verdigris-line underline-offset-4 hover:text-verdigris">Compare them</Link>.</p>
        </section>
        <section aria-labelledby="tasks-title">
          <h2 id="tasks-title" className={title}>Go straight to it</h2>
          <ul className="mt-6 border-b border-line-strong">
            {TASKS.map(({ text, to, at }) => <li key={text} className="border-t border-line-strong"><Link href={docHref(to, at)} className="group flex min-h-13.5 items-center justify-between gap-4 rounded-sm py-3 text-lg font-medium transition-colors hover:text-verdigris">{text}<ArrowRight aria-hidden className="size-4 shrink-0 text-ink-3 transition-[translate,color] duration-200 group-hover:translate-x-1 group-hover:text-verdigris" /></Link></li>)}
          </ul>
        </section>
      </div>
    </main>
  );
}
