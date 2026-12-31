import "server-only";
import { CONTENT } from "./content";
import { GROUPS } from "./pages";
import { flat, textOf, type Entry } from "./text";

/** Everything search knows: the top of each page, then each of its headings. */
export const entries = (): Entry[] => GROUPS.flatMap((g) => g.pages.flatMap((p) => [
  { slug: p.slug, page: p.title, group: g.title, id: "", title: p.title, text: p.about },
  ...flat(CONTENT[p.slug]).map((s) => ({ slug: p.slug, page: p.title, group: g.title, id: s.id, title: s.title, text: textOf(s.body) })),
]));
