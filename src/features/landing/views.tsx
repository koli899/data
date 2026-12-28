"use client";
import { Boxes, Focus, Orbit, Waypoints } from "lucide-react";
import Image from "next/image";
import { Tabs } from "radix-ui";
import view3d from "./shots/view-3d.webp";
import viewDiagram from "./shots/view-diagram.webp";
import viewFocus from "./shots/view-focus.webp";
import viewSchemas from "./shots/view-schemas.webp";

const VIEWS = [
  { id: "diagram", icon: Waypoints, title: "Diagram", text: "Every table and key. Pick one and the rest steps back.", image: viewDiagram, alt: "The orders table selected in the diagram. Lines run to the six tables it connects to, and a panel lists its keys and columns." },
  { id: "3d", icon: Orbit, title: "3D", text: "A layer for each schema and a block for each table. Taller blocks hold more rows.", image: view3d, alt: "The database in 3D: five schemas as stacked layers with a labelled block for each table." },
  { id: "schemas", icon: Boxes, title: "Schema map", text: "How the schemas lean on each other, and how many links cross between them.", image: viewSchemas, alt: "Five schemas as boxes joined by arrows. Each arrow carries the number of links between the two." },
  { id: "focus", icon: Focus, title: "One table", text: "A table and what is one, two or three steps away from it.", image: viewFocus, alt: "The orders table in the middle, with the tables it points to on the left and the tables and views that use it on the right." },
];

/** The same database, seen four ways. Always on a dark ground, so one set of screens is enough. */
export function Views() {
  return (
    <Tabs.Root defaultValue="diagram" orientation="vertical" className="mt-12 grid gap-6 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-10">
      <Tabs.List aria-label="Ways to see a database" className="scrollbar-none -mx-5 flex gap-1 overflow-x-auto px-5 md:-mx-8 md:px-8 lg:mx-0 lg:flex-col lg:gap-0 lg:px-0">
        {VIEWS.map(({ id, icon: Icon, title, text }) => (
          <Tabs.Trigger key={id} value={id} className="focus-inset group shrink-0 rounded-md border-line px-3.5 py-2.5 text-left transition-colors hover:bg-hover data-[state=active]:bg-raised lg:rounded-none lg:border-t lg:px-4 lg:py-5 lg:last:border-b lg:data-[state=active]:shadow-[inset_2px_0_0_var(--verdigris)]">
            <span className="flex items-center gap-2 text-lg font-semibold text-ink-2 group-data-[state=active]:text-ink"><Icon className="size-4 shrink-0 text-verdigris" aria-hidden />{title}</span>
            <span className="mt-1 hidden text-pretty text-base text-ink-2 lg:block">{text}</span>
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <div className="min-w-0">
        {VIEWS.map(({ id, text, image, alt }) => (
          <Tabs.Content key={id} value={id} forceMount className="rounded-xl data-[state=inactive]:hidden data-[state=active]:animate-in data-[state=active]:fade-in-0 data-[state=active]:duration-300">
            <p className="mb-4 text-pretty text-lg text-ink-2 lg:hidden">{text}</p>
            <Image src={image} alt={alt} placeholder="blur" sizes="(max-width: 639px) 150vw, (min-width: 1280px) 910px, (min-width: 1024px) 70vw, 94vw" className="h-auto w-full max-sm:aspect-square max-sm:object-cover rounded-xl shadow-[0_0_0_1px_var(--line-strong)]" />
          </Tabs.Content>
        ))}
      </div>
    </Tabs.Root>
  );
}
