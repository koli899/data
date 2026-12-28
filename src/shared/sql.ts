/**
 * A small SQL scanner. It only needs to know where statements, strings and
 * comments begin and end, which is enough to split scripts and classify intent.
 * It is a first gate: the READ ONLY transaction on the server is the real one.
 */
export type Statement = { text: string; start: number; end: number };

function skipQuoted(sql: string, i: number): number | null {
  const ch = sql[i];
  const next = sql[i + 1];
  if (ch === "-" && next === "-") {
    const end = sql.indexOf("\n", i);
    return end < 0 ? sql.length : end;
  }
  if (ch === "/" && next === "*") {
    let depth = 1; // Postgres block comments nest.
    let j = i + 2;
    while (j < sql.length && depth > 0) {
      if (sql[j] === "/" && sql[j + 1] === "*") { depth++; j += 2; }
      else if (sql[j] === "*" && sql[j + 1] === "/") { depth--; j += 2; }
      else j++;
    }
    return j;
  }
  if (ch === "'" || ch === '"') {
    const escapes = ch === "'" && /e/i.test(sql[i - 1] ?? "") && !/[\w$]/.test(sql[i - 2] ?? "");
    let j = i + 1;
    while (j < sql.length) {
      if (escapes && sql[j] === "\\") { j += 2; continue; }
      if (sql[j] === ch) {
        if (sql[j + 1] === ch) { j += 2; continue; }
        return j + 1;
      }
      j++;
    }
    return sql.length;
  }
  if (ch === "$" && !/[\w$]/.test(sql[i - 1] ?? "")) {
    const tag = /^\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/.exec(sql.slice(i, i + 66))?.[0];
    if (tag) {
      const end = sql.indexOf(tag, i + tag.length);
      return end < 0 ? sql.length : end + tag.length;
    }
  }
  return null;
}

export function splitStatements(sql: string): Statement[] {
  const out: Statement[] = [];
  let start = 0;
  const push = (end: number) => {
    const raw = sql.slice(start, end);
    if (stripComments(raw).trim()) {
      const lead = raw.length - raw.trimStart().length;
      out.push({ text: raw.trim(), start: start + lead, end: start + lead + raw.trim().length });
    }
    start = end + 1;
  };
  let i = 0;
  while (i < sql.length) {
    const skipped = skipQuoted(sql, i);
    if (skipped !== null) { i = skipped; continue; }
    if (sql[i] === ";") push(i);
    i++;
  }
  push(sql.length);
  return out;
}

/** Replaces comments with a space and leaves strings untouched. */
export function stripComments(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const skipped = skipQuoted(sql, i);
    if (skipped === null) { out += sql[i++]; continue; }
    const isComment = (sql[i] === "-" && sql[i + 1] === "-") || (sql[i] === "/" && sql[i + 1] === "*");
    out += isComment ? " " : sql.slice(i, skipped);
    i = skipped;
  }
  return out;
}

/** Same text with comments and the contents of quotes blanked, for keyword checks. */
function skeleton(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const skipped = skipQuoted(sql, i);
    if (skipped === null) { out += sql[i++]; continue; }
    out += " ";
    i = skipped;
  }
  return out;
}

const READ_VERBS = new Set(["select", "with", "values", "table", "show", "explain"]);
const WRITE_WORDS = /\b(insert\s+into|update|delete\s+from|merge\s+into|into)\b/i;

export type StatementKind = {
  verb: string;
  /** Allowed in read mode. */
  readOnly: boolean;
  /** Can be wrapped in a cursor so only the requested rows are read. */
  cursorable: boolean;
  /** Drops or rewrites data without a WHERE clause. Shown in the confirmation. */
  destructive: boolean;
};

export function classify(sql: string): StatementKind {
  const body = skeleton(sql).trim().replace(/^\(+\s*/, "");
  const verb = (/^[a-z]+/i.exec(body)?.[0] ?? "").toLowerCase();
  let readOnly = READ_VERBS.has(verb);
  if (verb === "with" && /\b(insert\s+into|update\s+\S+[\s\S]*\bset|delete\s+from|merge\s+into)\b/i.test(body)) readOnly = false;
  if (verb === "select" && /\bselect\b[\s\S]*?\binto\s+(?!strict\b)[\w"]/i.test(body.split(/\bfrom\b/i)[0])) readOnly = false;
  // EXPLAIN ANALYZE runs the statement it explains.
  if (verb === "explain" && /\banalyze\b/i.test(body) && WRITE_WORDS.test(body)) readOnly = false;
  const destructive =
    /^(drop|truncate)\b/i.test(body) ||
    (/^alter\b/i.test(body) && /\bdrop\b/i.test(body)) ||
    (/^(update|delete)\b/i.test(body) && !/\bwhere\b/i.test(body));
  return { verb, readOnly, cursorable: readOnly && verb !== "show" && verb !== "explain", destructive };
}

export function lineAndColumn(text: string, position: number) {
  const before = text.slice(0, Math.max(0, position));
  const line = before.split("\n").length;
  return { line, column: before.length - before.lastIndexOf("\n") };
}

const RESERVED = new Set(
  "all analyse analyze and any array as asc asymmetric both case cast check collate column constraint create current_date current_role current_time current_timestamp current_user default deferrable desc distinct do else end except false fetch for foreign from grant group having in initially intersect into lateral leading limit localtime localtimestamp not null offset on only or order placing primary references returning select session_user some symmetric table then to trailing true union unique user using variadic when where window with".split(" "),
);

/** Quotes only when needed so generated SQL stays readable. Always safe. */
export function quoteIdent(name: string): string {
  return /^[a-z_][a-z0-9_]*$/.test(name) && !RESERVED.has(name) ? name : `"${name.replaceAll('"', '""')}"`;
}

export const qualified = (schema: string, name: string) => `${quoteIdent(schema)}.${quoteIdent(name)}`;

/** Hides passwords before SQL is stored in history or in the browser. */
export const redactSecrets = (sql: string) =>
  sql
    .replace(/(\bpassword\s+)(?:e)?'(?:[^']|'')*'/gi, "$1'***'")
    .replace(/(\bpassword\s*=\s*)[^\s'"&;,)]+/gi, "$1***")
    .replace(/(\b[a-z][\w+.-]*:\/\/[^\s:/@']+:)[^\s@']+@/gi, "$1***@");
