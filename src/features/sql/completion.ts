import { indexSnapshot } from "@/shared/derive";
import { formatCompact } from "@/shared/format";
import type { DatabaseSnapshot, TableMeta } from "@/shared/metadata";
import { qualified, quoteIdent, splitStatements } from "@/shared/sql";

export type Suggestion = { label: string; insert: string; kind: "table" | "column" | "schema" | "keyword" | "function" | "join"; detail: string; rank: number };

const KEYWORDS = "SELECT FROM WHERE JOIN LEFT JOIN|INNER JOIN|CROSS JOIN|FULL JOIN|ON GROUP BY|ORDER BY|HAVING LIMIT OFFSET WITH AS DISTINCT UNION ALL|UNION CASE WHEN THEN ELSE END AND OR NOT NULL IS NULL|IS NOT NULL|IN BETWEEN LIKE ILIKE EXISTS ASC DESC NULLS LAST|OVER PARTITION BY|VALUES INSERT INTO|UPDATE SET DELETE FROM|RETURNING EXPLAIN CREATE TABLE|CREATE INDEX|ALTER TABLE|LATERAL FILTER"
  .split("|").flatMap((part) => (/^(LEFT|INNER|CROSS|FULL|GROUP|ORDER|UNION|IS|NULLS|PARTITION|INSERT|DELETE|CREATE|ALTER) /.test(part) ? [part] : part.split(" ")));
const FUNCTIONS = "count sum avg min max coalesce nullif now date_trunc extract age to_char round floor ceil abs lower upper length substring trim concat string_agg array_agg jsonb_agg jsonb_build_object row_number rank dense_rank lag lead first_value percentile_cont generate_series greatest least cast".split(" ");

const NAME = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_][\w$]*)`;
const unquote = (s: string) => (s.startsWith('"') ? s.slice(1, -1).replaceAll('""', '"') : s.toLowerCase());
const NOT_ALIAS = /^(on|using|where|join|left|right|inner|full|cross|natural|group|order|limit|offset|having|union|set|values|as|lateral|returning|window|fetch|for|tablesample)$/i;

function resolve(snapshot: DatabaseSnapshot, path: string[]): TableMeta | undefined {
  const [schema, name] = path.length > 1 ? path.slice(-2) : [null, path[0]];
  const hits = snapshot.tables.filter((t) => t.name === name && (schema === null || t.schema === schema));
  return hits.find((t) => t.schema === "public") ?? hits[0];
}

/** Tables named in a statement, by alias or by name, in the order they appear. */
export function tablesInScope(snapshot: DatabaseSnapshot, sql: string): { alias: string; table: TableMeta }[] {
  const out: { alias: string; table: TableMeta }[] = [];
  const pattern = new RegExp(String.raw`\b(?:from|join|update|into)\s+(?:only\s+)?(${NAME}(?:\s*\.\s*${NAME})?)(?:\s+(?:as\s+)?(${NAME}))?((?:\s*,\s*${NAME}(?:\s*\.\s*${NAME})?(?:\s+(?:as\s+)?${NAME})?)*)`, "gi");
  const add = (ref: string, alias: string | undefined) => {
    const path = [...ref.matchAll(new RegExp(NAME, "g"))].map((m) => unquote(m[0]));
    const table = resolve(snapshot, path);
    if (table) out.push({ alias: alias && !NOT_ALIAS.test(alias) ? unquote(alias) : table.name, table });
  };
  for (const m of sql.matchAll(pattern)) {
    add(m[1], m[2]);
    for (const more of (m[3] ?? "").split(",").slice(1)) {
      const parts = new RegExp(String.raw`^\s*(${NAME}(?:\s*\.\s*${NAME})?)(?:\s+(?:as\s+)?(${NAME}))?`, "i").exec(more);
      if (parts) add(parts[1], parts[2]);
    }
  }
  return out;
}

const columnsOf = (table: TableMeta, rank: number, prefix = ""): Suggestion[] =>
  table.columns.map((c, i) => ({ label: prefix + c.name, insert: prefix + quoteIdent(c.name), kind: "column", detail: `${c.type}${table.primaryKey.includes(c.name) ? ", primary key" : ""}  ${table.name}`, rank: rank + i / 1000 }));

const tableItem = (t: TableMeta, rank: number, bare = false): Suggestion => ({
  label: t.name, insert: bare || t.schema === "public" ? quoteIdent(t.name) : qualified(t.schema, t.name), kind: "table",
  detail: `${t.schema}${t.rowEstimate !== null ? `, ${formatCompact(t.rowEstimate)} rows` : ""}`, rank,
});

/** Suggestions for the cursor: what fits here first, everything else after. */
export function complete(snapshot: DatabaseSnapshot, sql: string, offset: number): Suggestion[] {
  const statement = splitStatements(sql).find((s) => offset >= s.start && offset <= s.end + 1);
  const text = statement?.text ?? "";
  const before = sql.slice(statement ? Math.min(statement.start, offset) : 0, offset);
  const scope = tablesInScope(snapshot, text);
  const ident = (s: string) => quoteIdent(s);

  const dotted = new RegExp(String.raw`(${NAME})\s*\.\s*(?:"?[\w$]*)$`).exec(before);
  if (dotted) {
    const name = unquote(dotted[1]);
    const owner = scope.find((s) => s.alias === name)?.table;
    if (owner) return columnsOf(owner, 0);
    const inSchema = snapshot.tables.filter((t) => t.schema === name);
    if (inSchema.length) return inSchema.map((t) => tableItem(t, 0, true));
    const table = resolve(snapshot, [name]);
    return table ? columnsOf(table, 0) : [];
  }

  const lead = before.replace(/"?[\w$]*$/, "");
  const last = /\b(select|from|join|update|into|table|where|on|by|having|set|and|or|using|limit)\b(?![\s\S]*\b(?:select|from|join|update|into|table|where|on|by|having|set|and|or|using|limit)\b)/i.exec(lead)?.[1].toLowerCase();
  const wantsTable = last !== undefined && /^(from|join|update|into|table)$/.test(last) && /(?:\b(?:from|join|update|into|table)\s+|,\s*)$/i.test(lead);
  const items: Suggestion[] = [];

  if (last === "on" && /\bon\s+$/i.test(lead)) {
    // Offer the foreign key between the newest table and any other one already joined.
    const { outgoing } = indexSnapshot(snapshot);
    const joined = tablesInScope(snapshot, before);
    const newest = joined.at(-1);
    for (const other of newest ? joined.slice(0, -1) : []) {
      for (const [a, b] of [[newest!, other], [other, newest!]] as const) {
        for (const r of outgoing.get(a.table.id) ?? []) {
          if (r.target !== b.table.id) continue;
          const on = r.sourceColumns.map((c, i) => `${ident(a.alias)}.${ident(c)} = ${ident(b.alias)}.${ident(r.targetColumns[i])}`).join(" AND ");
          items.push({ label: on, insert: on, kind: "join", detail: "Foreign key", rank: 0 });
        }
      }
    }
    for (const s of joined) items.push({ label: s.alias, insert: `${ident(s.alias)}.`, kind: "table", detail: s.table.id, rank: 1 });
    return items;
  }
  if (wantsTable) {
    // Tables one foreign key away from what's already here come first.
    const { neighbours } = indexSnapshot(snapshot);
    const near = new Set(last === "join" ? scope.flatMap((s) => [...(neighbours.get(s.table.id) ?? [])]) : []);
    return [
      ...snapshot.tables.map((t) => tableItem(t, near.has(t.id) ? 0 : 1)),
      ...snapshot.schemas.map((s): Suggestion => ({ label: s.name, insert: `${ident(s.name)}.`, kind: "schema", detail: "Schema", rank: 2 })),
    ];
  }
  const many = scope.length > 1;
  scope.forEach((s, i) => {
    items.push(...columnsOf(s.table, 1 + i / 10, many ? `${ident(s.alias)}.` : ""));
    if (many) items.push({ label: s.alias, insert: ident(s.alias), kind: "table", detail: s.table.id, rank: 2 });
  });
  items.push(...KEYWORDS.map((k): Suggestion => ({ label: k, insert: k, kind: "keyword", detail: "", rank: 3 })));
  items.push(...FUNCTIONS.map((f): Suggestion => ({ label: f, insert: `${f}($0)`, kind: "function", detail: "Function", rank: 4 })));
  items.push(...snapshot.tables.map((t) => tableItem(t, 5)));
  return items;
}
