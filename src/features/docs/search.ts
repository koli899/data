import type { Entry } from "./text";

export type Hit = Entry & { snippet: string };

const wordsOf = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);
/** A word at its start is worth more than one in the middle of another. */
const startsIn = (text: string, word: string) => text.startsWith(word) || new RegExp(`[^\\p{L}\\p{N}]${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(text);

/** Sections that hold every word, the ones with it in a heading first. "On" is the page someone is reading: of two equal answers, its own is meant. */
export function searchDocs(entries: Entry[], query: string, on?: string, most = 14): Hit[] {
  const words = wordsOf(query);
  if (!words.length) return [];
  const found: { hit: Hit; score: number; at: number }[] = [];
  entries.forEach((entry, at) => {
    const places = [[entry.title, 12], [entry.page, 9], [entry.also ?? "", 7], [entry.text, 2]].map(([text, worth]) => ({ text: String(text).toLowerCase(), worth: Number(worth) }));
    let score = 0;
    for (const word of words) {
      const best = Math.max(...places.map(({ text, worth }) => (!text.includes(word) ? 0 : startsIn(text, word) ? worth : 1)));
      if (!best) return;
      score += best;
    }
    const whole = words.join(" ");
    if (places[0].text === whole || (places[1].text === whole && !entry.id)) score += 20;
    // The top of a page stands for all of it.
    if (!entry.id && startsIn(places[1].text, whole)) score += 6;
    if (words.length > 1 && places.some(({ text }) => text.includes(whole))) score += 5;
    if (entry.slug === on) score += 4;
    found.push({ hit: { ...entry, snippet: snippet(entry.text, words) }, score, at });
  });
  return found.sort((a, b) => b.score - a.score || a.at - b.at).slice(0, most).map((f) => f.hit);
}

/** The words around the first match, cut between words. */
export function snippet(text: string, words: string[], length = 120): string {
  const lower = text.toLowerCase();
  const at = words.map((w) => lower.indexOf(w)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  let from = Math.max(0, at - 36);
  if (from) from = lower.indexOf(" ", from) + 1;
  if (text.length - from <= length) return `${from ? "…" : ""}${text.slice(from)}`;
  const end = text.lastIndexOf(" ", from + length);
  return `${from ? "…" : ""}${text.slice(from, end > from ? end : from + length)}…`;
}

/** Splits a text so that the words someone looked for can be marked. */
export function marked(text: string, query: string): { text: string; hit: boolean }[] {
  const words = wordsOf(query).sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length) return [{ text, hit: false }];
  return text.split(new RegExp(`(${words.join("|")})`, "gi")).map((part, i) => ({ text: part, hit: i % 2 === 1 })).filter((p) => p.text);
}
