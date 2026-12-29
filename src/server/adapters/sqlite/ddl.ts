import "server-only";

/**
 * SQLite's catalog is the text of the CREATE statements, and its PRAGMAs leave out names of constraints,
 * CHECK rules, index expressions and what a view reads. Those come from the text, by way of these tokens.
 */
export type Token = { kind: "word" | "name" | "string" | "other"; text: string; start: number; end: number };

const TOKEN = /\s+|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'[^']*(?:''[^']*)*'|"[^"]*(?:""[^"]*)*"|`[^`]*(?:``[^`]*)*`|\[[^\]]*\]|[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*|[\s\S]/g;

export function tokenize(sql: string): Token[] {
  const out: Token[] = [];
  for (const m of sql.matchAll(TOKEN)) {
    const raw = m[0], first = raw[0];
    if (/^\s/.test(raw) || raw.startsWith("--") || raw.startsWith("/*")) continue;
    const at = { start: m.index, end: m.index + raw.length };
    if (first === "'" && raw.length > 1) out.push({ kind: "string", text: raw.slice(1, -1).replaceAll("''", "'"), ...at });
    else if ((first === '"' || first === "`") && raw.length > 1) out.push({ kind: "name", text: raw.slice(1, -1).replaceAll(first + first, first), ...at });
    else if (first === "[" && raw.length > 1) out.push({ kind: "name", text: raw.slice(1, -1), ...at });
    else out.push({ kind: /^[A-Za-z_\u0080-\uffff]/.test(raw) ? "word" : "other", text: raw, ...at });
  }
  return out;
}

const is = (t: Token | undefined, ...words: string[]) => t?.kind === "word" && words.includes(t.text.toLowerCase());
const sign = (t: Token | undefined, text: string) => t?.kind === "other" && t.text === text;

/** The index just after the bracket that closes the one at `open`. */
function closing(tokens: Token[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (sign(tokens[i], "(")) depth++;
    else if (sign(tokens[i], ")") && --depth === 0) return i + 1;
  }
  return tokens.length;
}

/** What stands between the outermost commas of a bracketed list. */
function parts(tokens: Token[], open: number): Token[][] {
  const out: Token[][] = [[]];
  let depth = 0;
  for (const t of tokens.slice(open + 1, closing(tokens, open) - 1)) {
    if (sign(t, "(")) depth++;
    if (sign(t, ")")) depth--;
    if (depth === 0 && sign(t, ",")) out.push([]);
    else out.at(-1)!.push(t);
  }
  return out.filter((p) => p.length);
}

const names = (tokens: Token[], open: number) => parts(tokens, open).map((p) => p[0].text);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export type TableDdl = {
  checks: { name: string | null; columns: string[]; expression: string }[];
  /** Names given to keys, found again by their columns. */
  keys: { type: "primary" | "unique" | "foreign"; name: string; columns: string[] }[];
  /** Columns that a CHECK limits to a list of texts, which is how SQLite does enums. */
  choices: Map<string, string[]>;
};

/** Reads the definitions between the outer brackets of CREATE TABLE. */
export function readTable(sql: string, columns: string[]): TableDdl {
  const out: TableDdl = { checks: [], keys: [], choices: new Map() };
  const tokens = tokenize(sql);
  const open = tokens.findIndex((t) => sign(t, "("));
  if (open < 0) return out;
  const known = (t: Token) => (t.kind === "word" || t.kind === "name" ? columns.find((c) => same(c, t.text)) : undefined);
  for (const part of parts(tokens, open)) {
    const rule = part[0].kind === "word" && is(part[0], "constraint", "primary", "unique", "check", "foreign");
    const own = rule ? null : (known(part[0]) ?? null);
    let name: string | null = null;
    for (let i = rule ? 0 : 1; i < part.length; i++) {
      const t = part[i];
      if (is(t, "constraint") && part[i + 1]) { name = part[++i].text; continue; }
      if (is(t, "check") && sign(part[i + 1], "(")) {
        const end = closing(part, i + 1), inner = part.slice(i + 2, end - 1);
        const used = [...new Set(inner.map(known).filter((c) => c !== undefined))];
        out.checks.push({ name, columns: used, expression: inner.length ? sql.slice(inner[0].start, inner.at(-1)!.end) : "" });
        // status IN ('new', 'paid')
        const column = inner[0] && known(inner[0]);
        if (column && is(inner[1], "in") && sign(inner[2], "(") && closing(inner, 2) === inner.length) {
          const list = parts(inner, 2);
          if (list.length && list.every((p) => p.length === 1 && p[0].kind === "string")) out.choices.set(column, list.map((p) => p[0].text));
        }
        name = null;
        i = end - 1;
      } else if (is(t, "primary", "unique")) {
        const at = is(t, "primary") ? i + 2 : i + 1;
        if (name) out.keys.push({ type: is(t, "primary") ? "primary" : "unique", name, columns: own ? [own] : sign(part[at], "(") ? names(part, at) : [] });
        name = null;
      } else if (is(t, "foreign") && sign(part[i + 2], "(")) {
        if (name) out.keys.push({ type: "foreign", name, columns: names(part, i + 2) });
        name = null;
      } else if (is(t, "references") && own) {
        if (name) out.keys.push({ type: "foreign", name, columns: [own] });
        name = null;
      } else if (is(t, "not", "null", "default", "collate", "generated")) name = null;
      if (sign(t, "(")) i = closing(part, i) - 1;
    }
  }
  return out;
}

/** The columns or expressions of CREATE INDEX as written, and its WHERE. */
export function readIndex(sql: string): { columns: string[]; predicate: string | null } {
  const tokens = tokenize(sql), open = tokens.findIndex((t) => sign(t, "("));
  if (open < 0) return { columns: [], predicate: null };
  const end = closing(tokens, open);
  const columns = parts(tokens, open).map((p) => {
    let last = p.length;
    if (is(p[last - 1], "asc", "desc")) last--;
    if (is(p[last - 2], "collate")) last -= 2;
    return sql.slice(p[0].start, p[last - 1].end);
  });
  const where = is(tokens[end], "where") && tokens[end + 1] ? sql.slice(tokens[end + 1].start, tokens.at(-1)!.end) : null;
  return { columns, predicate: where };
}

const AFTER_FROM = ["where", "group", "order", "having", "limit", "union", "intersect", "except", "select", "window", "returning", "set"];

/** The tables and views a SELECT names after FROM and JOIN, without the ones it defines itself with WITH. */
export function readSources(sql: string): string[] {
  const tokens = tokenize(sql), found = new Set<string>(), own = new Set<string>();
  // Each bracket is a place of its own: a subquery, a joined group or just an expression.
  const stack = [{ from: false, expect: false }];
  tokens.forEach((t, i) => {
    const here = stack.at(-1)!;
    if (sign(t, "(")) stack.push({ from: here.expect, expect: here.expect });
    else if (sign(t, ")")) { if (stack.length > 1) stack.pop(); stack.at(-1)!.expect = false; }
    else if (sign(t, ",")) here.expect = here.from;
    else if (is(t, "from")) { here.from = true; here.expect = true; }
    else if (is(t, "join")) here.expect = true;
    else if (is(t, ...AFTER_FROM)) { here.from = false; here.expect = false; }
    else if (is(t, "as") && (sign(tokens[i + 1], "(") || (is(tokens[i + 1], "materialized", "not") && here.from === false))) {
      // name AS ( ... ) or name (a, b) AS ( ... )
      let at = i - 1;
      if (sign(tokens[at], ")")) { let depth = 0; for (; at >= 0; at--) { if (sign(tokens[at], ")")) depth++; if (sign(tokens[at], "(") && --depth === 0) break; } at--; }
      if (tokens[at]) own.add(tokens[at].text.toLowerCase());
    } else if (here.expect && t.kind !== "other") {
      // main.orders names the schema first.
      if (sign(tokens[i + 1], ".")) return;
      // A function that returns rows, such as json_each(...), isn't a table.
      if (!sign(tokens[i + 1], "(")) found.add(t.text);
      here.expect = false;
    }
  });
  return [...found].filter((name) => !own.has(name.toLowerCase()));
}

/** The query of CREATE VIEW. */
export function viewQuery(sql: string): string {
  const tokens = tokenize(sql);
  let i = 0;
  while (i < tokens.length && !is(tokens[i], "as")) i = sign(tokens[i], "(") ? closing(tokens, i) : i + 1;
  return tokens[i + 1] ? sql.slice(tokens[i + 1].start) : sql;
}
