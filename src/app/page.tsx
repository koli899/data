import { ArrowRight, Braces, Check, ChevronDown, Download, FileClock, Gauge, ListTree, Save, Search, SunMoon, TabletSmartphone } from "lucide-react";
import Link from "next/link";
import { Wordmark } from "@/components/brand";
import { ThemeMenu } from "@/components/theme";
import { Button } from "@/components/ui/button";
import { Core } from "@/features/landing/core";
import { Ground } from "@/features/landing/ground";
import { HeroMap } from "@/features/landing/hero-map";
import { PasswordPath } from "@/features/landing/password-path";
import { Shot } from "@/features/landing/shot";
import chartDark from "@/features/landing/shots/chart-dark.webp";
import chartLight from "@/features/landing/shots/chart-light.webp";
import designerDark from "@/features/landing/shots/designer-dark.webp";
import designerLight from "@/features/landing/shots/designer-light.webp";
import explorerDark from "@/features/landing/shots/explorer-dark.webp";
import explorerLight from "@/features/landing/shots/explorer-light.webp";
import sqlDark from "@/features/landing/shots/sql-dark.webp";
import sqlLight from "@/features/landing/shots/sql-light.webp";
import { Views } from "@/features/landing/views";
import { currentUser } from "@/server/auth/session";
import { env } from "@/server/env";
import { BRAND } from "@/shared/brand";
import { ENGINES } from "@/shared/engines";

const NAV = [["Explorer", "#explorer"], ["Diagram", "#diagram"], ["SQL and charts", "#sql"], ["Security", "#security"], ["Questions", "#questions"]] as const;

const PROMISES = ["Read-only unless you say otherwise", "Runs on your own server", "Sample database included"];

/** Measured once against a million-row table on a local PostgreSQL 16. The page says so. */
const TIMINGS = [
  { what: "Open the next page", seconds: 0.011, label: "11 ms" },
  { what: "Sort by a column with no index", seconds: 0.6, label: "0.6 s" },
  { what: "Jump straight to page 9,000", seconds: 1, label: "1.0 s" },
  { what: "Search every column", seconds: 1.7, label: "1.7 s" },
];

const EXTRAS = [
  { icon: Search, title: "Jump anywhere", text: "Ctrl K finds any table, column or page." },
  { icon: Gauge, title: "Explain a query", text: "See how your database plans to run it before you do." },
  { icon: Save, title: "Saved queries", text: "Keep the ones you come back to, next to the editor." },
  { icon: FileClock, title: "Query history", text: "What you ran, how long it took and what went wrong." },
  { icon: Download, title: "CSV and JSON export", text: "All the rows that match your filter, not just the page." },
  { icon: Braces, title: "Readable JSON", text: "Fold and unfold it beside the row it belongs to." },
  { icon: SunMoon, title: "Light and dark", text: "Both drawn on purpose, or follow your system." },
  { icon: TabletSmartphone, title: "Phone and tablet", text: "Look something up when you’re away from your desk." },
];

const SAFEGUARDS = [
  ["Passwords are encrypted", "They are sealed with AES-256-GCM before they are saved, with a key kept outside the database."],
  ["Reading is the default", "Writing has to be turned on for a connection, and each change asks first."],
  ["Every query has limits", "Statements stop at a time limit and results at a row limit, so a forgotten join can’t tie up your database."],
  ["The network is fenced", "A hosted copy refuses private and internal addresses unless you allow them, and records every connection change and write."],
];

const names = (available: boolean) => ENGINES.filter((e) => e.available === available).map((e) => e.label).join(", ").replace(/, ([^,]*)$/, " and $1");
const QUESTIONS = [
  ["Can it change my database?", "Not unless you let it. Every connection starts read-only. If you turn writing on, each statement that changes something still asks first. For a database that matters, also connect with a role that can only read."],
  ["Which databases does it work with?", `${names(true)} today. MySQL needs version 8.0.16 or later, MariaDB 10.5 or later, and MongoDB 5.0 or later. A SQLite file has to be on the server the app runs on. ${names(false)} is planned, and the connection form says so.`],
  ["Do I need a database to try it?", "No. Every account can open a sample database: a made-up coffee importer with 22 tables and 180,000 rows, running on real PostgreSQL."],
  ["Does it copy my data?", `No. ${BRAND.name} reads the structure to draw it, and reads rows when you open them. It keeps your connections, saved queries and query history, and nothing else from your database.`],
  ["Will it cope with a big schema?", "Yes. Rows come a page at a time from the database, and large diagrams are grouped so related tables stay together. We’ve tried it with 320 tables."],
  ["Can I host it myself?", "Yes, that’s how it is meant to run. It is one Node.js app that keeps everything in one folder, so there is no other service to set up."],
];

const START = [
  ["Create an account", "A name, an email and a password. It stays on this server."],
  ["Open the sample, or paste a URL", "A connection URL fills in the form. Test it before you save."],
  ["Look around", "The overview, the diagram and every table are ready as soon as it connects."],
];

const heading = "text-balance text-[clamp(1.85rem,3.8vw,3rem)] font-semibold leading-[1.06] tracking-[-0.03em]";
const lead = "max-w-[52ch] text-pretty text-lg text-ink-2 md:text-xl md:leading-relaxed";
const wrap = "mx-auto max-w-7xl px-5 md:px-8 2xl:max-w-[92rem]";

export default async function LandingPage() {
  const user = await currentUser();
  const start = user ? { href: "/connections", label: "Open the app" } : env.allowSignups ? { href: "/sign-up", label: "Create an account" } : { href: "/sign-in", label: "Sign in" };
  return (
    <div className="bg-canvas">
      <a href="#main" className="sr-only z-50 rounded-md bg-ink px-3 py-2 text-canvas focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>
      <header className="landing-header sticky top-0 z-30 border-b border-transparent bg-canvas">
        <div className={`${wrap} flex h-14 items-center gap-2`}>
          <Link href="/" className="rounded-md"><Wordmark /></Link>
          <nav aria-label="On this page" className="ml-8 mr-auto flex items-center gap-1 max-lg:invisible">
            {NAV.map(([label, href]) => <a key={href} href={href} className="rounded-md px-3 py-1.5 text-sm font-medium text-ink-2 transition-colors hover:bg-hover hover:text-ink max-lg:hidden">{label}</a>)}
            <Link href="/docs" className="rounded-md px-3 py-1.5 text-sm font-medium text-ink-2 transition-colors hover:bg-hover hover:text-ink max-lg:hidden">Docs</Link>
          </nav>
          <ThemeMenu />
          {!user && env.allowSignups && <Button asChild variant="ghost"><Link href="/sign-in">Sign in</Link></Button>}
          <Button asChild variant="primary" className={user ? undefined : "max-sm:hidden"}><Link href={start.href}>{start.label}</Link></Button>
        </div>
      </header>

      <main id="main" className="[&_[id]]:scroll-mt-20">
        <section className="flex min-h-[calc(100svh-3.5rem)] flex-col">
          <div className={`${wrap} grid w-full items-center gap-x-10 gap-y-10 pb-12 pt-[clamp(2rem,5vh,3.75rem)] lg:grid-cols-2 lg:pb-[clamp(2rem,5vh,3.75rem)]`}>
            <div>
              <h1 className="rise max-w-[13ch] text-balance text-[clamp(2.65rem,5.6vw,5rem)] font-semibold leading-[0.98] tracking-[-0.045em]">{BRAND.tagline}</h1>
              <p className="rise mt-6 max-w-[44ch] text-pretty text-lg text-ink-2 [animation-delay:80ms] md:text-xl md:leading-relaxed">Connect a PostgreSQL, MySQL, MariaDB, SQLite or MongoDB database and {BRAND.name} draws it for you: schemas, tables, keys and the relationships between them, with the records one click below.</p>
              <div className="rise mt-8 grid gap-3 [animation-delay:160ms] sm:w-fit sm:grid-cols-2">
                <Button asChild variant="primary" size="lg"><Link href={start.href}>{start.label} <ArrowRight /></Link></Button>
                <Button asChild size="lg"><Link href="/docs" prefetch>See what it does</Link></Button>
              </div>
              <ul className="rise mt-7 flex flex-wrap gap-x-6 gap-y-2 text-base text-ink-2 [animation-delay:240ms]">
                {PROMISES.map((p) => <li key={p} className="flex items-center gap-2.5"><Check className="size-4 shrink-0 text-verdigris" aria-hidden />{p}</li>)}
              </ul>
            </div>
            <div className="rise [animation-delay:200ms]"><HeroMap /></div>
          </div>
          <Ground className="flex-1" />
        </section>

        <Core />

        <section id="explorer" aria-labelledby="explorer-title" className="border-y border-line bg-panel py-16 lg:py-24">
          <div className={wrap}>
            <div className="grid gap-x-16 gap-y-5 lg:grid-cols-2 lg:items-end">
              <h2 id="explorer-title" className={heading}>Browse a million rows like a spreadsheet</h2>
              <p className={lead}>Sort, filter and search run in the database, so your browser only ever holds one page. Hide columns, drag them around, select rows and export what matches.</p>
            </div>
            <Shot light={explorerLight} dark={explorerDark} alt="The orders table filtered to euros and sorted by total, with two rows selected." sizes="(min-width: 1536px) 1408px, (min-width: 1280px) 1216px, 94vw" focus="78% 0" className="mt-12" />
            <div className="mt-14 grid gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
              <div>
                <h3 className="text-2xl font-semibold tracking-tight">Timed on a table with 1,000,000 rows</h3>
                <p className="mt-2 max-w-[40ch] text-pretty text-base text-ink-2">Time spent in the database, measured once on one laptop with PostgreSQL 16. Yours will differ.</p>
              </div>
              <dl className="grid content-start gap-y-4">
                {TIMINGS.map(({ what, seconds, label }) => (
                  <div key={what} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1.5 sm:grid-cols-[16rem_minmax(0,1fr)_4rem] sm:items-center">
                    <dt className="text-base">{what}</dt>
                    <dd className="contents">
                      <span aria-hidden className="h-2 rounded-r-[4px] bg-[var(--series-1)] max-sm:order-last max-sm:col-span-2" style={{ width: `max(3px, ${(seconds / 1.7) * 100}%)` }} />
                      <span className="tnum text-right text-lg font-semibold">{label}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>

        <section id="diagram" aria-labelledby="diagram-title" className="dark bg-canvas py-16 text-ink lg:py-24">
          <div className={wrap}>
            <div className="grid gap-x-16 gap-y-5 lg:grid-cols-2 lg:items-end">
              <h2 id="diagram-title" className={heading}>A diagram that keeps up with the schema</h2>
              <p className={lead}>It is laid out from live metadata, so there is nothing to draw or maintain. Search it, hide what you don’t need, or turn the whole database in 3D.</p>
            </div>
            <Views />
          </div>
        </section>

        <section id="sql" aria-label="SQL and charts" className={`${wrap} py-16 lg:py-24`}>
          <div className="grid gap-x-10 gap-y-16 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <Shot light={sqlLight} dark={sqlDark} alt="The SQL Playground with a five-table join and its results below." sizes="(min-width: 1536px) 810px, (min-width: 1280px) 700px, 94vw" focus="0 0" />
              <h2 className="mt-7 text-2xl font-semibold tracking-tight">SQL that knows your schema</h2>
              <p className="mt-2 max-w-[54ch] text-pretty text-lg text-ink-2">Type <code className="rounded-sm bg-sunken px-1 py-0.5 font-mono text-[0.85em]">join</code> and it suggests tables linked by a foreign key, with the condition filled in. Errors are marked on the line that caused them.</p>
            </div>
            <div className="lg:col-span-5 lg:pt-20">
              <Shot light={chartLight} dark={chartDark} alt="A bar chart of order totals by month, split by currency." sizes="(min-width: 1280px) 490px, 94vw" />
              <h2 className="mt-7 text-2xl font-semibold tracking-tight">Charts from the real rows</h2>
              <p className="mt-2 max-w-[54ch] text-pretty text-lg text-ink-2">Chart a table or any query result. The grouping happens in the database, and the SQL behind every chart is there to read.</p>
            </div>
          </div>
          <div className="mt-16 grid items-center gap-x-14 gap-y-8 lg:mt-24 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <h2 className={heading}>Sketch the next table first</h2>
              <p className={`${lead} mt-5`}>Bring in tables you already have, add new ones beside them and drag between columns to link them. {BRAND.name} writes the SQL. Nothing reaches the database until you run it.</p>
            </div>
            <Shot light={designerLight} dark={designerDark} alt="The Schema Designer with five tables and the relationships between them." sizes="(min-width: 1536px) 810px, (min-width: 1280px) 700px, 94vw" focus="45% 40%" className="lg:col-span-7" />
          </div>
          <div className="mt-16 lg:mt-20">
            <h2 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight"><ListTree className="size-5 text-verdigris" aria-hidden /> Also in {BRAND.name}</h2>
            <ul className="mt-7 grid grid-cols-2 gap-x-6 sm:gap-x-10 lg:grid-cols-4">
              {EXTRAS.map(({ icon: Icon, title, text }) => (
                <li key={title} className="border-t border-line-strong py-5 lg:py-6">
                  <Icon className="mb-3 size-5 text-ink-2" aria-hidden />
                  <h3 className="text-lg font-semibold">{title}</h3><p className="mt-0.5 text-pretty text-base text-ink-2">{text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="security" aria-labelledby="security-title" className="border-y border-line bg-sunken py-16 lg:py-24">
          <div className={wrap}>
            <h2 id="security-title" className={`${heading} max-w-[20ch]`}>Careful with a database that matters</h2>
            <PasswordPath />
            <dl className="mt-16 grid gap-x-10 sm:grid-cols-2 lg:grid-cols-4">
              {SAFEGUARDS.map(([title, text]) => <div key={title} className="border-t border-line-strong py-6"><dt className="text-lg font-semibold">{title}</dt><dd className="mt-1.5 text-pretty text-base text-ink-2">{text}</dd></div>)}
            </dl>
          </div>
        </section>

        <section id="questions" aria-labelledby="questions-title" className={`${wrap} grid gap-x-16 gap-y-10 py-16 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:py-24`}>
          <div>
            <h2 id="questions-title" className={heading}>Before you connect</h2>
            <ul aria-label="Databases" className="mt-7 flex flex-wrap gap-2">
              {ENGINES.map((e) => <li key={e.id} className={`flex h-8 items-center gap-2 rounded-md border px-3 text-sm font-medium ${e.available ? "border-verdigris-line bg-verdigris-soft text-ink" : "border-line text-ink-2"}`}>{e.available && <Check className="size-3.5 text-verdigris" aria-hidden />}{e.label}<span className="text-xs font-normal text-ink-2">{e.available ? "Works today" : "Planned"}</span></li>)}
            </ul>
            <Link href="/docs/databases" className="group mt-5 inline-flex items-center gap-1.5 rounded-sm text-base font-medium hover:text-verdigris">How to connect each one <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-1" aria-hidden /></Link>
          </div>
          <div className="border-b border-line-strong">
            {QUESTIONS.map(([q, a], i) => (
              <details key={q} open={i === 0} className="group border-t border-line-strong">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-6 rounded-md py-5 text-lg font-semibold [&::-webkit-details-marker]:hidden">{q}<ChevronDown className="size-4.5 shrink-0 text-ink-3 transition-transform duration-200 group-open:rotate-180" aria-hidden /></summary>
                <p className="max-w-[64ch] text-pretty pb-6 text-lg text-ink-2">{a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      <div className="dark border-t border-line bg-canvas text-ink">
        <section aria-labelledby="start-title" className={`${wrap} grid gap-x-16 gap-y-12 py-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:py-24`}>
          <div>
            <h2 id="start-title" className="max-w-[12ch] text-balance text-[clamp(2.4rem,6vw,4.75rem)] font-semibold leading-[1] tracking-[-0.045em]">Break ground on yours</h2>
            <div className="mt-9"><Button asChild variant="primary" size="lg"><Link href={start.href}>{start.label} <ArrowRight /></Link></Button></div>
          </div>
          <ol>
            {START.map(([title, text], i) => (
              <li key={title} className="grid grid-cols-[2.25rem_minmax(0,1fr)] border-t border-line-strong py-5"><span className="tnum text-lg font-semibold text-copper">{i + 1}</span><div><h3 className="text-lg font-semibold">{title}</h3><p className="mt-0.5 text-pretty text-base text-ink-2">{text}</p></div></li>
            ))}
          </ol>
        </section>
        <Ground layers={3} />
        <footer className={`${wrap} flex flex-wrap items-start justify-between gap-x-16 gap-y-8 py-12`}>
          <div className="max-w-[44ch]">
            <Wordmark />
            <p className="mt-3 text-pretty text-sm text-ink-2">Every screen on this page shows {BRAND.name}’s sample database. Its people and companies are made up.</p>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-7 gap-y-3 text-sm text-ink-2">
            {NAV.map(([label, href]) => <a key={href} href={href} className="hover:text-ink">{label}</a>)}
            <Link href="/docs" className="hover:text-ink">Docs</Link>
            <Link href={user ? "/connections" : "/sign-in"} className="font-medium text-ink hover:underline">{user ? "Open the app" : "Sign in"}</Link>
          </nav>
        </footer>
      </div>
    </div>
  );
}
