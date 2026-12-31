import type { Metadata } from "next";
import Link from "next/link";
import { Mark, Wordmark } from "@/components/brand";
import { ThemeMenu } from "@/components/theme";
import { Button } from "@/components/ui/button";
import { DocsMenu } from "@/features/docs/nav";
import { DocsSearch, SearchButton, SearchIconButton } from "@/features/docs/search-dialog";
import { currentUser } from "@/server/auth/session";
import { env } from "@/server/env";
import { BRAND } from "@/shared/brand";

export const metadata: Metadata = { title: { default: "Documentation", template: `%s · ${BRAND.name} docs` } };

export default async function DocsLayout({ children }: LayoutProps<"/docs">) {
  const user = await currentUser();
  const start = user ? { href: "/connections", label: "Open the app" } : env.allowSignups ? { href: "/sign-up", label: "Create an account" } : { href: "/sign-in", label: "Sign in" };
  return (
    <DocsSearch>
      <a href="#main" className="sr-only z-50 rounded-md bg-ink px-3 py-2 text-canvas focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>
      <header className="sticky top-0 z-30 border-b border-line bg-canvas">
        <div className="mx-auto flex h-14 max-w-[92rem] items-center gap-2 px-5 md:px-8">
          <DocsMenu />
          <Link href="/" aria-label={`${BRAND.name} home page`} className="rounded-md"><Wordmark className="max-sm:hidden" /><Mark className="sm:hidden" /></Link>
          <span aria-hidden className="mx-1 h-4 w-px rotate-[20deg] bg-line-strong" />
          <Link href="/docs" className="rounded-md px-1 text-base font-medium text-ink-2 transition-colors hover:text-ink">Docs</Link>
          <SearchButton className="ml-auto w-60 max-md:hidden lg:w-72" />
          <SearchIconButton className="ml-auto md:hidden" />
          <ThemeMenu />
          {!user && env.allowSignups && <Button asChild variant="ghost" className="max-lg:hidden"><Link href="/sign-in">Sign in</Link></Button>}
          <Button asChild variant="primary" className="max-sm:hidden"><Link href={start.href}>{start.label}</Link></Button>
        </div>
      </header>
      {children}
      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[92rem] flex-wrap items-center justify-between gap-x-10 gap-y-4 px-5 py-8 text-sm text-ink-2 md:px-8">
          <p>Screens show the sample database. Its people and companies are made up.</p>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-7 gap-y-3"><Link href="/" className="hover:text-ink">Home page</Link><Link href="/docs" className="hover:text-ink">All pages</Link><Link href={start.href} className="font-medium text-ink hover:underline">{start.label}</Link></nav>
        </div>
      </footer>
    </DocsSearch>
  );
}
