import { homeSchema, indexSnapshot } from "@/shared/derive";
import { formatCompact, typeName } from "@/shared/format";
import { isView, type DatabaseSnapshot, type TableMeta } from "@/shared/metadata";
import { dialectOf, qualified, quoteIdent, splitStatements, type Dialect } from "@/shared/sql";
import { completeShell } from "./completion-mongo";

export type Suggestion = { label: string; insert: string; kind: "table" | "column" | "schema" | "keyword" | "function" | "join" | "operator"; detail: string; rank: number };

const phrases = (list: string) => list.split("|").flatMap((part) => (/^(LEFT|INNER|CROSS|FULL|GROUP|ORDER|UNION|IS|NULLS|PARTITION|INSERT|DELETE|CREATE|ALTER|SHOW|ON DUPLICATE|ON CONFLICT|EXPLAIN) /.test(part) ? [part] : part.split(" ")));
/** MongoDB has no SQL. Its suggestions are worked out in completion-mongo. */
type SqlDialect = Exclude<Dialect, "mongo">;
const KEYWORDS: Record<SqlDialect, string[]> = {
  postgres: phrases("SELECT FROM WHERE JOIN|LEFT JOIN|INNER JOIN|CROSS JOIN|FULL JOIN|ON|GROUP BY|ORDER BY|HAVING LIMIT OFFSET WITH AS DISTINCT|UNION ALL|UNION|CASE WHEN THEN ELSE END AND OR NOT NULL|IS NULL|IS NOT NULL|IN BETWEEN LIKE ILIKE EXISTS ASC DESC|NULLS LAST|OVER|PARTITION BY|VALUES|INSERT INTO|UPDATE SET|DELETE FROM|RETURNING EXPLAIN|CREATE TABLE|CREATE INDEX|ALTER TABLE|LATERAL FILTER"),
  mysql: phrases("SELECT FROM WHERE|JOIN|LEFT JOIN|INNER JOIN|CROSS JOIN|ON|GROUP BY|ORDER BY|HAVING LIMIT OFFSET WITH AS DISTINCT|UNION ALL|UNION|CASE WHEN THEN ELSE END AND OR NOT NULL|IS NULL|IS NOT NULL|IN BETWEEN LIKE REGEXP EXISTS ASC DESC OVER|PARTITION BY|VALUES|INSERT INTO|ON DUPLICATE KEY UPDATE|UPDATE SET|DELETE FROM|REPLACE INTERVAL EXPLAIN DESCRIBE|SHOW TABLES|SHOW CREATE TABLE|CREATE TABLE|CREATE INDEX|ALTER TABLE"),
  sqlite: phrases("SELECT FROM WHERE JOIN|LEFT JOIN|INNER JOIN|CROSS JOIN|FULL JOIN|ON|GROUP BY|ORDER BY|HAVING LIMIT OFFSET WITH AS DISTINCT|UNION ALL|UNION|CASE WHEN THEN ELSE END AND OR NOT NULL|IS NULL|IS NOT NULL|IN BETWEEN LIKE GLOB EXISTS ASC DESC|NULLS LAST|FILTER OVER|PARTITION BY|VALUES|INSERT INTO|ON CONFLICT DO UPDATE|UPDATE SET|DELETE FROM|RETURNING|EXPLAIN QUERY PLAN|PRAGMA|CREATE TABLE|CREATE INDEX|ALTER TABLE"),
};
const FUNCTIONS: Record<SqlDialect, string[]> = {
  postgres: "count sum avg min max coalesce nullif now date_trunc extract age to_char round floor ceil abs lower upper length substring trim concat string_agg array_agg jsonb_agg jsonb_build_object row_number rank dense_rank lag lead first_value percentile_cont generate_series greatest least cast".split(" "),
  mysql: "COUNT SUM AVG MIN MAX COALESCE IFNULL NULLIF IF NOW CURDATE DATE DATE_FORMAT DATE_ADD DATE_SUB DATEDIFF TIMESTAMPDIFF YEAR MONTH DAY HOUR EXTRACT UNIX_TIMESTAMP ROUND FLOOR CEIL ABS LOWER UPPER CHAR_LENGTH SUBSTRING TRIM CONCAT CONCAT_WS GROUP_CONCAT REPLACE JSON_EXTRACT JSON_OBJECT JSON_ARRAYAGG JSON_UNQUOTE ROW_NUMBER RANK DENSE_RANK LAG LEAD FIRST_VALUE GREATEST LEAST CAST".split(" "),
  sqlite: "count sum avg min max total median group_concat coalesce ifnull nullif iif date time datetime julianday strftime unixepoch round floor ceil abs lower upper length substr trim replace instr printf typeof json_extract json_object json_group_array json_each row_number rank dense_rank lag lead first_value cast".split(" "),
};

// SQLite reads [names in brackets] too.
const NAME = String.raw`(?:"(?:[^"]|"")+"|${"`"}(?:[^${"`"}]|${"``"})+${"`"}|\[[^\]]+\]|[A-Za-z_][\w$]*)`;
// Postgres folds bare names to lower case. The others keep them as typed.
const unquote = (s: string, dialect: Dialect) =>
  s.startsWith('"') ? s.slice(1, -1).replaceAll('""', '"') : s.startsWith("`") ? s.slice(1, -1).replaceAll("``", "`") : s.startsWith("[") ? s.slice(1, -1) : dialect === "postgres" ? s.toLowerCase() : s;
// SQLite doesn't care about capitals in names, nor does MySQL on Windows and macOS, so neither does this.
const sameName = (a: string, b: string, dialect: Dialect) => (dialect === "postgres" ? a === b : a.toLowerCase() === b.toLowerCase());
// Words that can follow a table, so they are never its alias. Taking JOIN for one would hide the next table.
const ALIAS = String.raw`(?!(?:on|using|where|join|left|right|inner|full|cross|natural|straight_join|group|order|limit|offset|having|union|intersect|except|set|select|values|as|lateral|returning|window|fetch|for|lock|partition|use|force|ignore|tablesample)\b)${NAME}`;
const TABLE = String.raw`(${NAME}(?:\s*\.\s*${NAME})?)(?:\s+(?:as\s+)?(${ALIAS}))?`;

function resolve(snapshot: DatabaseSnapshot, path: string[]): TableMeta | undefined {
  const [schema, name] = path.length > 1 ? path.slice(-2) : [null, path[0]];
  const dialect = dialectOf(snapshot.engine), same = (a: string, b: string) => sameName(a, b, dialect);
  const hits = snapshot.tables.filter((t) => same(t.name, name) && (schema === null || same(t.schema, schema)));
  const home = homeSchema(snapshot);
  return hits.find((t) => t.schema === home) ?? hits[0];
}

/** Tables named in a statement, by alias or by name, in the order they appear. */
export function tablesInScope(snapshot: DatabaseSnapshot, sql: string): { alias: string; table: TableMeta }[] {
  const out: { alias: string; table: TableMeta }[] = [];
  const dialect = dialectOf(snapshot.engine);
  const pattern = new RegExp(String.raw`\b(?:from|join|update|into)\s+(?:only\s+)?${TABLE}((?:\s*,\s*${TABLE.replaceAll(/\((?!\?)/g, "(?:")})*)`, "gi");
  const add = (ref: string, alias: string | undefined) => {
    const path = [...ref.matchAll(new RegExp(NAME, "g"))].map((m) => unquote(m[0], dialect));
    const table = resolve(snapshot, path);
    if (table) out.push({ alias: alias ? unquote(alias, dialect) : table.name, table });
  };
  for (const m of sql.matchAll(pattern)) {
    add(m[1], m[2]);
    for (const more of (m[3] ?? "").split(",").slice(1)) {
      const parts = new RegExp(String.raw`^\s*${TABLE}`, "i").exec(more);
      if (parts) add(parts[1], parts[2]);
    }
  }
  return out;
}

const columnsOf = (table: TableMeta, dialect: Dialect, rank: number, prefix = ""): Suggestion[] =>
  table.columns.map((c, i) => ({ label: prefix + c.name, insert: prefix + quoteIdent(c.name, dialect), kind: "column", detail: `${typeName(c.type)}${table.primaryKey.includes(c.name) ? ", primary key" : ""}  ${table.name}`, rank: rank + i / 1000 }));

const tableItem = (t: TableMeta, snapshot: DatabaseSnapshot, rank: number, bare = false): Suggestion => ({
  label: t.name, insert: bare || t.schema === homeSchema(snapshot) ? quoteIdent(t.name, dialectOf(snapshot.engine)) : qualified(t.schema, t.name, dialectOf(snapshot.engine)), kind: "table",
  detail: `${snapshot.engine !== "sqlite" ? t.schema : isView(t.kind) ? "View" : "Table"}${t.rowEstimate !== null ? `, ${formatCompact(t.rowEstimate)} rows` : ""}`, rank,
});

/** Suggestions for the cursor: what fits here first, everything else after. */
export function complete(snapshot: DatabaseSnapshot, sql: string, offset: number): Suggestion[] {
  const dialect = dialectOf(snapshot.engine);
  if (dialect === "mongo") return completeShell(snapshot, sql, offset).items;
  const statement = splitStatements(sql, dialect).find((s) => offset >= s.start && offset <= s.end + 1);
  const text = statement?.text ?? "";
  const before = sql.slice(statement ? Math.min(statement.start, offset) : 0, offset);
  const scope = tablesInScope(snapshot, text);
  const ident = (s: string) => quoteIdent(s, dialect);

  const dotted = new RegExp(String.raw`(${NAME})\s*\.\s*(?:["${"`"}[]?[\w$]*)$`).exec(before);
  if (dotted) {
    const name = unquote(dotted[1], dialect);
    const owner = scope.find((s) => sameName(s.alias, name, dialect))?.table;
    if (owner) return columnsOf(owner, dialect, 0);
    const inSchema = snapshot.tables.filter((t) => sameName(t.schema, name, dialect));
    if (inSchema.length) return inSchema.map((t) => tableItem(t, snapshot, 0, true));
    const table = resolve(snapshot, [name]);
    return table ? columnsOf(table, dialect, 0) : [];
  }

  const lead = before.replace(/["`[]?[\w$]*$/, "");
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
      ...snapshot.tables.map((t) => tableItem(t, snapshot, near.has(t.id) ? 0 : 1)),
      // A SQLite file has only one.
      ...(dialect === "sqlite" ? [] : snapshot.schemas).map((s): Suggestion => ({ label: s.name, insert: `${ident(s.name)}.`, kind: "schema", detail: dialect === "mysql" ? "Database" : "Schema", rank: 2 })),
    ];
  }
  const many = scope.length > 1;
  scope.forEach((s, i) => {
    items.push(...columnsOf(s.table, dialect, 1 + i / 10, many ? `${ident(s.alias)}.` : ""));
    if (many) items.push({ label: s.alias, insert: ident(s.alias), kind: "table", detail: s.table.id, rank: 2 });
  });
  items.push(...KEYWORDS[dialect].map((k): Suggestion => ({ label: k, insert: k, kind: "keyword", detail: "", rank: 3 })));
  items.push(...FUNCTIONS[dialect].map((f): Suggestion => ({ label: f, insert: `${f}($0)`, kind: "function", detail: "Function", rank: 4 })));
  items.push(...snapshot.tables.map((t) => tableItem(t, snapshot, 5)));
  return items;
}
