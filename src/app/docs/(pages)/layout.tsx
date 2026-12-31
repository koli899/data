import { DocsNav } from "@/features/docs/nav";

/** The list of pages stays in place while the page beside it changes. */
export default function PagesLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-[92rem] px-5 md:px-8">
      <aside className="sticky top-14 -ml-3 h-[calc(100dvh-3.5rem)] w-62 shrink-0 overflow-y-auto overscroll-contain border-r border-line pr-4 max-lg:hidden xl:w-66"><DocsNav className="py-9" /></aside>
      {children}
    </div>
  );
}
