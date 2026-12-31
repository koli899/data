import { isValidElement } from "react";
import { Doc, type Section } from "./parts";

/** Elements that sit inside a sentence. Everything else starts a new one. */
const INLINE = new Set<unknown>(["a", "b", "code", "em", "kbd", "strong", "span", Doc]);
/** Properties that say how something looks or where it leads. The rest can hold words. */
const NOT_WORDS = new Set(["id", "to", "at", "href", "src", "className", "style", "lang", "engine", "tone", "key", "light", "dark", "sizes"]);

/** The words of a page, read from its elements without drawing them. */
export function textOf(node: unknown): string {
  return read(node).replace(/\s+/g, " ").replace(/ ([.,;:!?])/g, "$1").trim();
}
/** Inside a sentence, pieces follow each other as they are. The cells of a table and the items of a list are "apart". */
function read(node: unknown, apart = false): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map((item) => read(item, apart)).join(apart ? " " : "");
  if (!node || typeof node !== "object") return "";
  if (isValidElement<Record<string, unknown>>(node)) {
    const { children, ...props } = node.props;
    const inside = Object.entries(props).filter(([name, value]) => !NOT_WORDS.has(name) && (name === "title" || typeof value === "object")).map(([name, value]) => ` ${name === "title" ? ended(read(value)) : read(value, true)} `).join("") + read(children);
    return INLINE.has(node.type) ? inside : ` ${inside} `;
  }
  return Object.entries(node).filter(([name]) => !NOT_WORDS.has(name)).map(([, value]) => ` ${read(value, true)} `).join("");
}

/** A title has no full stop of its own, and would run into the sentence after it. */
const ended = (title: string) => (/[.:?!]\s*$/.test(title) || !title.trim() ? title : `${title}.`);

export type Reference = { to: string; at?: string };
/** Every link to another page, so a test can follow them. */
export function linksIn(node: unknown): Reference[] {
  if (Array.isArray(node)) return node.flatMap(linksIn);
  if (!node || typeof node !== "object") return [];
  if (isValidElement<Record<string, unknown>>(node)) return [...(node.type === Doc ? [{ to: node.props.to as string, at: node.props.at as string | undefined }] : []), ...Object.values(node.props).flatMap(linksIn)];
  return Object.values(node).flatMap(linksIn);
}

/** Headings with the ones below them, in reading order. */
export const flat = (sections: Section[]): (Omit<Section, "more"> & { under: boolean })[] =>
  sections.flatMap(({ more = [], ...s }) => [{ ...s, under: false }, ...more.map((m) => ({ ...m, under: true }))]);

/** One heading, as search knows it. */
export type Entry = {
  slug: string; page: string; group: string; id: string; title: string; text: string;
  /** Words people look for that the text itself doesn’t use. */
  also?: string;
};
