import Link from "next/link";
import { Button } from "@/components/ui/button";
import { SearchButton } from "@/features/docs/search-dialog";

export default function NotFound() {
  return (
    <main id="main" className="docs-enter mx-auto min-w-0 max-w-[30rem] flex-1 py-24">
      <h1 className="text-balance text-2xl font-semibold tracking-tight">This page isn’t in the documentation</h1>
      <p className="mt-2 text-lg text-ink-2">The address may be old or have a typing mistake in it. Look it up, or choose from all pages.</p>
      <div className="mt-6 space-y-3"><SearchButton large /><Button asChild size="lg" className="w-full"><Link href="/docs">See all pages</Link></Button></div>
    </main>
  );
}
