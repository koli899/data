/** Exact > prefix > word start > substring > scattered letters. Lower is better; null is no match. */
export function score(text: string, query: string): number | null {
  const t = text.toLowerCase();
  const q = query.toLowerCase();
  if (t === q) return 0;
  if (t.startsWith(q)) return 1 + t.length / 1000;
  const at = t.indexOf(q);
  if (at >= 0) return (/[\s_.-]/.test(t[at - 1]) ? 2 : 3) + t.length / 1000;
  let i = 0;
  let gaps = 0;
  for (const ch of q.replace(/\s+/g, "")) {
    const next = t.indexOf(ch, i);
    if (next < 0) return null;
    gaps += next - i;
    i = next + 1;
  }
  return gaps > q.length * 3 ? null : 5 + gaps / 10;
}

export function rankMatches<T>(items: T[], query: string, label: (item: T) => string, extra?: (item: T) => string | undefined): T[] {
  return items
    .flatMap((item) => {
      const main = score(label(item), query);
      const other = extra?.(item)?.toLowerCase().includes(query.toLowerCase()) ? 4 : null;
      const best = main === null ? other : other === null ? main : Math.min(main, other);
      return best === null ? [] : [{ item, best }];
    })
    .sort((a, b) => a.best - b.best)
    .map((r) => r.item);
}
