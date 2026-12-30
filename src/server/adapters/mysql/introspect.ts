import "server-only";
import type { Cell } from "@/shared/browse";
import {
  tableId, type ColumnMeta, type ConstraintMeta, type DatabaseSnapshot, type IndexMeta,
  type ReferentialAction, type RelationMeta, type TableKind, type TableMeta,
} from "@/shared/metadata";
import { qualified, quoteIdent, quoteText } from "@/shared/sql";
import type { MysqlSession } from "./executor";
import { atLeast, isOn, type Flavor } from "./flavor";
import { typeFamily } from "./values";

const SYSTEM = "('information_schema', 'mysql', 'performance_schema', 'sys')";
/** Live statistics cost one lookup per table, so very large servers get MySQL's cached ones. */
const LIVE_STATS_TABLES = 2_000;

const ident = (name: string) => quoteIdent(name, "mysql");
const ticked = (name: string) => `\`${name.replaceAll("`", "``")}\``;
const num = (v: Cell) => (v === null ? null : Number(v));

/** Reads the labels out of enum('a','it''s'). */
export function enumLabels(type: string): string[] | null {
  if (!/^enum\(/i.test(type)) return null;
  return [...type.matchAll(/'((?:[^'\\]|''|\\.)*)'/g)].map((m) => m[1].replaceAll("''", "'").replace(/\\(.)/g, "$1"));
}

/** The dictionary stores expressions with charset marks and escaped quotes that nobody typed. */
const tidy = (expression: string) => expression.replace(/\\'/g, "'").replace(/_utf8mb[34]'/g, "'");

function defaultOf(value: Cell, type: string, extra: string, flavor: Flavor): string | null {
  if (value === null) return null;
  const update = /on update (\S+)/i.exec(extra)?.[1];
  // MariaDB stores a default the way you would type it, and the word NULL when there is none.
  if (flavor.engine === "mariadb") return value === "NULL" ? null : update ? `${value} ON UPDATE ${update}` : value;
  const numeric = ["number", "boolean"].includes(typeFamily(type));
  const text = /DEFAULT_GENERATED/i.test(extra)
    ? (/^CURRENT_TIMESTAMP/i.test(value) ? value : `(${tidy(value)})`)
    : numeric || /^CURRENT_TIMESTAMP/i.test(value) ? value : quoteText(value, "mysql");
  return update ? `${text} ON UPDATE ${update}` : text;
}

function group<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row), list = map.get(k);
    if (list) list.push(row);
    else map.set(k, [row]);
  }
  return map;
}

type ViewLink = [viewSchema: string, view: string, tableSchema: string, table: string];
/** Views looked up one by one when the server doesn't list what they read. */
const VIEW_LOOKUPS = 200;

/** Finds the tables in the text of a view, which the server has rewritten so that every name is quoted. */
function tablesRead(text: string): [schema: string | undefined, table: string][] {
  const names = text.replace(/'(?:[^'\\]|''|\\.)*'/g, "''").matchAll(/(?:\b|_)(?:from|join)\s+\(*(?:`((?:[^`]|``)+)`\.)?`((?:[^`]|``)+)`/gi);
  return [...names].map(([, schema, table]) => [schema?.replaceAll("``", "`"), table.replaceAll("``", "`")]);
}

/** MariaDB has no list of the tables a view reads, but gives the text of all views at once. It's empty for views whose text this user may not see. */
async function mariadbViewLinks(session: MysqlSession): Promise<ViewLink[]> {
  const views = await session.query(`SELECT table_schema, table_name, view_definition FROM information_schema.views WHERE table_schema NOT IN ${SYSTEM}`);
  // Here tables always come with their database. A name without one belongs to a WITH.
  return views.flatMap(([schema, view, text]) => tablesRead(text ?? "").flatMap(([from, table]): ViewLink[] => (from ? [[schema!, view!, from, table]] : [])));
}

/**
 * The tables every view reads. Early 8.0 releases hide this list from ordinary users, so there
 * it's read from the text of the view. The caller drops pairs that aren't tables.
 */
async function viewLinks(session: MysqlSession, home: string): Promise<ViewLink[]> {
  const links = await session.query(`SELECT DISTINCT view_schema, view_name, table_schema, table_name FROM information_schema.view_table_usage WHERE view_schema NOT IN ${SYSTEM}`) as ViewLink[];
  const listed = new Set(links.map(([schema, view]) => tableId(schema, view)));
  const views = await session.query(`SELECT table_schema, table_name FROM information_schema.views WHERE table_schema NOT IN ${SYSTEM} ORDER BY table_schema <> ?, 1, 2`, [home]) as [string, string][];
  const unlisted = views.filter(([a, b]) => !listed.has(tableId(a, b))).slice(0, VIEW_LOOKUPS);
  if (!unlisted.length) return links;
  const atHome = new Set((await session.query("SELECT table_name FROM information_schema.tables WHERE table_schema = ?", [home])).map(([name]) => name));
  for (const [schema, view] of unlisted) {
    // Not allowed, or the view no longer works. Either way there's nothing to draw.
    const text = await session.query(`SHOW CREATE VIEW ${qualified(schema, view, "mysql")}`).then((rows) => rows[0]?.[1] ?? "", (error: { errno?: number }) => {
      if (error.errno === 1142 || error.errno === 1356 || error.errno === 1146) return "";
      throw error;
    });
    // MySQL leaves out the name of the database that is open. A name that isn't there either belongs to a WITH.
    for (const [from, table] of tablesRead(text)) if (from || atHome.has(table)) links.push([schema, view, from ?? home, table]);
  }
  return links;
}

/** MariaDB, and MySQL before 8.0.19, write a display width that means nothing, as in bigint(20). tinyint(1) is how it says yes or no. */
const plainType = (type: string) => (type === "tinyint(1)" ? type : type.replace(/^((?:tiny|small|medium|big)?int|year)\(\d+\)(?=$| unsigned$)/, "$1"));

/**
 * MySQL calls a schema a database. The one that was asked for is shown, together with
 * every other one that foreign keys or views tie to it, directly or through others.
 */
async function linkedSchemas(session: MysqlSession, home: string, visible: Set<Cell>, views: ViewLink[], mariadb: boolean): Promise<string[]> {
  const links = [
    ...await session.query(mariadb
      ? "SELECT DISTINCT table_schema, referenced_table_schema FROM information_schema.key_column_usage WHERE referenced_table_schema <> table_schema"
      : "SELECT DISTINCT constraint_schema, unique_constraint_schema FROM information_schema.referential_constraints WHERE constraint_schema <> unique_constraint_schema"),
    ...views.filter(([from, , to]) => from !== to && visible.has(to)).map(([from, , to]) => [from, to]),
  ] as [string, string][];
  const found = new Set([home]);
  for (let size = 0; size !== found.size; ) {
    size = found.size;
    for (const [a, b] of links) if (found.has(a) !== found.has(b)) found.add(a).add(b);
  }
  return [home, ...[...found].filter((s) => s !== home).sort((a, b) => a.localeCompare(b))];
}

/** How long to spend on foreign key rules that have to be asked for one table at a time. */
const RULES_BUDGET_MS = 15_000;
const FOREIGN_KEY = /^\s*CONSTRAINT `((?:[^`]|``)+)` FOREIGN KEY .*?(?: ON DELETE (CASCADE|SET NULL|SET DEFAULT|NO ACTION|RESTRICT))?(?: ON UPDATE (CASCADE|SET NULL|SET DEFAULT|NO ACTION|RESTRICT))?,?$/gm;

/**
 * MariaDB hides ON DELETE and ON UPDATE from users who may only SELECT, which is the kind of
 * user the app asks for. SHOW CREATE TABLE tells them, so it fills in what the catalog left out.
 */
async function fillRules(session: MysqlSession, keys: Cell[][]) {
  const until = Date.now() + RULES_BUDGET_MS;
  for (const rows of group(keys.filter((k) => k[7] === null), (k) => tableId(k[0]!, k[1]!)).values()) {
    if (Date.now() > until) break;
    const [[, text]] = await session.query(`SHOW CREATE TABLE ${qualified(rows[0][0]!, rows[0][1]!, "mysql")}`);
    const rules = new Map([...(text ?? "").matchAll(FOREIGN_KEY)].map((m) => [m[1].replaceAll("``", "`"), m]));
    for (const row of rows) [row[7], row[8]] = [rules.get(row[2]!)?.[3] ?? null, rules.get(row[2]!)?.[2] ?? null];
  }
  // The statement leaves out the rule that every key starts with.
  for (const row of keys) [row[7], row[8]] = [row[7] ?? "RESTRICT", row[8] ?? "RESTRICT"];
}

export async function introspectMysql(session: MysqlSession, flavor: Flavor, version: string): Promise<DatabaseSnapshot> {
  const mariadb = flavor.engine === "mariadb";
  const [[home, user, readOnly, lowerCase]] = await session.query("SELECT DATABASE(), CURRENT_USER(), @@GLOBAL.read_only, @@lower_case_table_names");
  const siblings = await session.query(`
    SELECT s.schema_name, SUM(t.data_length + t.index_length)
    FROM information_schema.schemata s LEFT JOIN information_schema.tables t ON t.table_schema = s.schema_name AND t.table_type <> 'VIEW'
    WHERE s.schema_name NOT IN ${SYSTEM} GROUP BY 1 ORDER BY 1`);
  const views = mariadb ? await mariadbViewLinks(session) : await viewLinks(session, home!);
  const schemas = await linkedSchemas(session, home!, new Set(siblings.map(([name]) => name)), views, mariadb);
  const scope = `IN (${schemas.map(() => "?").join(", ")})`;

  const [[tableCount]] = await session.query(`SELECT COUNT(*) FROM information_schema.tables WHERE table_schema ${scope}`, schemas);
  if (!mariadb && Number(tableCount) <= LIVE_STATS_TABLES) await session.query("SET SESSION information_schema_stats_expiry = 0");
  // MariaDB lists its sequences as tables too.
  const rels = await session.query(`
    SELECT table_schema, table_name, table_type, table_comment, table_rows, data_length + index_length, index_length, create_options, engine
    FROM information_schema.tables WHERE table_schema ${scope} AND table_type <> 'SEQUENCE' ORDER BY table_schema, table_name`, schemas);
  const cols = await session.query(`
    SELECT table_schema, table_name, column_name, ordinal_position, column_type, is_nullable, column_default, extra, column_comment
    FROM information_schema.columns WHERE table_schema ${scope} ORDER BY table_schema, table_name, ordinal_position`, schemas);
  const idxs = await session.query(`
    SELECT table_schema, table_name, index_name, non_unique, column_name, collation, sub_part, index_type, ${mariadb ? `${atLeast(version, [10, 6, 0]) ? "IF(ignored = 'YES', 'NO', 'YES')" : "'YES'"}, NULL` : "is_visible, expression"}
    FROM information_schema.statistics WHERE table_schema ${scope} ORDER BY table_schema, table_name, index_name <> 'PRIMARY', index_name, seq_in_index`, schemas);
  const fks = await session.query(`
    SELECT k.table_schema, k.table_name, k.constraint_name, k.column_name, k.referenced_table_schema, k.referenced_table_name, k.referenced_column_name, r.update_rule, r.delete_rule
    FROM information_schema.key_column_usage k ${mariadb ? "LEFT JOIN" : "JOIN"} information_schema.referential_constraints r ON r.constraint_schema = k.constraint_schema AND r.constraint_name = k.constraint_name AND r.table_name = k.table_name
    WHERE k.table_schema ${scope} AND k.referenced_table_name IS NOT NULL ORDER BY k.table_schema, k.table_name, k.constraint_name, k.ordinal_position`, schemas);
  if (mariadb) await fillRules(session, fks);
  const checks = await session.query(mariadb ? `
    SELECT constraint_schema, table_name, constraint_name, check_clause, 'YES'
    FROM information_schema.check_constraints WHERE constraint_schema ${scope} ORDER BY 1, 2, 3` : `
    SELECT t.table_schema, t.table_name, t.constraint_name, c.check_clause, t.enforced
    FROM information_schema.table_constraints t JOIN information_schema.check_constraints c ON c.constraint_schema = t.constraint_schema AND c.constraint_name = t.constraint_name
    WHERE t.table_schema ${scope} AND t.constraint_type = 'CHECK' ORDER BY 1, 2, 3`, schemas);
  const parts = await session.query(`
    SELECT table_schema, table_name, COUNT(*) FROM information_schema.partitions WHERE table_schema ${scope} AND partition_name IS NOT NULL GROUP BY 1, 2`, schemas);

  // Where the file system ignores capitals, references may be spelled differently from the table.
  const fold = (id: string) => (lowerCase === "0" ? id : id.toLowerCase());
  const at = (schema: Cell, name: Cell) => fold(tableId(schema!, name!));
  const byTable = (row: Cell[]) => at(row[0], row[1]);
  // In MariaDB, JSON is another name for LONGTEXT with a check named after the column. Shown as what was asked for.
  const checkOf = (row: Cell[], column: Cell) => `${byTable(row)}.${column}`;
  const validated = new Set(!mariadb ? [] : checks.filter((c) => c[3]!.toLowerCase() === `json_valid(${ticked(c[2]!)})`.toLowerCase()).map((c) => checkOf(c, c[2])));
  const json = new Set(cols.filter((c) => c[4] === "longtext" && validated.has(checkOf(c, c[2]))).map((c) => checkOf(c, c[2])));
  for (const row of cols) row[4] = json.has(checkOf(row, row[2])) ? "json" : plainType(row[4]!);
  const colsBy = group(cols, byTable), idxsBy = group(idxs, byTable), fksBy = group(fks, byTable), checksBy = group(checks.filter((c) => !json.has(checkOf(c, c[2]))), byTable);
  const partsBy = new Map(parts.map((p) => [byTable(p), Number(p[2])]));
  const idOf = new Map(rels.map((r) => [byTable(r), tableId(r[0]!, r[1]!)]));

  const relations: RelationMeta[] = [];
  const tables = rels.map((r): TableMeta => {
    const [schema, name] = [r[0]!, r[1]!], key = byTable(r), place = qualified(schema, name, "mysql");
    const isView = r[2] === "VIEW", partitions = partsBy.get(key) ?? 0;
    const kind: TableKind = isView ? "view" : /^(FEDERATED|CONNECT|SPIDER)$/i.test(r[8] ?? "") ? "foreign" : partitions ? "partitioned" : "table";

    const columns = (colsBy.get(key) ?? []).map(([, , column, position, type, nullable, fallback, extra, comment]): ColumnMeta => ({
      name: column!, position: Number(position), type: type!, family: typeFamily(type!), nullable: nullable === "YES",
      default: isView || /(STORED|VIRTUAL) GENERATED/i.test(extra!) ? null : defaultOf(fallback, type!, extra!, flavor),
      generated: /STORED GENERATED/i.test(extra!) ? "stored" : /VIRTUAL GENERATED/i.test(extra!) ? "virtual" : null,
      identity: /auto_increment/i.test(extra!), enumValues: enumLabels(type!), comment: comment || null,
    }));
    const nullable = new Set(columns.filter((c) => c.nullable).map((c) => c.name));

    const indexes = [...group(idxsBy.get(key) ?? [], (i) => i[2]!).values()].map((rows): IndexMeta => {
      const [, , index, nonUnique, , , , method, visible] = rows[0];
      const names = rows.map((i) => i[4] ?? `(${tidy(i[9] ?? "")})`);
      const listed = rows.map((i, n) => `${i[4] ? ident(i[4]) : names[n]}${i[6] ? `(${i[6]})` : ""}${i[5] === "D" ? " DESC" : ""}`).join(", ");
      const primary = index === "PRIMARY", unique = nonUnique === "0";
      const word = method === "FULLTEXT" || method === "SPATIAL" || method === "VECTOR" ? `${method} ` : unique ? "UNIQUE " : "";
      return {
        name: index!, method: method!.toLowerCase(), columns: names, unique, primary, valid: true, predicate: null,
        definition: primary ? `ALTER TABLE ${place} ADD PRIMARY KEY (${listed})` : `CREATE ${word}INDEX ${ident(index!)} ON ${place} (${listed})${visible === "NO" ? (mariadb ? " IGNORED" : " INVISIBLE") : ""}`,
        sizeBytes: null, scans: null,
      };
    });
    const primaryKey = indexes.find((i) => i.primary)?.columns ?? [];

    const keys = [...group(fksBy.get(key) ?? [], (f) => f[2]!).values()].map((rows) => {
      const sourceColumns = rows.map((f) => f[3]!), targetColumns = rows.map((f) => f[6]!);
      const [, , constraint, , toSchema, toName, , onUpdate, onDelete] = rows[0];
      const list = (names: string[]) => names.map(ident).join(", ");
      // What a key without a rule reports, and the two mean the same to InnoDB.
      const rule = (word: string, action: Cell) => (action === (mariadb ? "RESTRICT" : "NO ACTION") ? "" : ` ON ${word} ${action}`);
      return {
        name: constraint!, sourceColumns, targetColumns, target: idOf.get(at(toSchema, toName)),
        onUpdate: onUpdate as ReferentialAction, onDelete: onDelete as ReferentialAction,
        definition: `FOREIGN KEY (${list(sourceColumns)}) REFERENCES ${qualified(toSchema!, toName!, "mysql")} (${list(targetColumns)})${rule("DELETE", onDelete)}${rule("UPDATE", onUpdate)}`,
      };
    });
    const source = tableId(schema, name);
    for (const k of keys) {
      if (!k.target) continue;
      const sameSet = (names: string[]) => names.length === k.sourceColumns.length && names.every((c) => k.sourceColumns.includes(c));
      relations.push({
        id: `${source}:${k.name}`, name: k.name, source, sourceColumns: k.sourceColumns, target: k.target, targetColumns: k.targetColumns,
        cardinality: indexes.some((i) => i.unique && sameSet(i.columns)) ? "one-to-one" : "one-to-many",
        optional: k.sourceColumns.some((c) => nullable.has(c)), onUpdate: k.onUpdate, onDelete: k.onDelete,
        indexed: indexes.some((i) => i.method === "btree" && sameSet(i.columns.slice(0, k.sourceColumns.length))),
      });
    }

    const constraints: ConstraintMeta[] = [
      ...indexes.filter((i) => i.unique).map((i): ConstraintMeta => ({
        name: i.name, type: i.primary ? "primary" : "unique", columns: i.columns, definition: `${i.primary ? "PRIMARY KEY" : "UNIQUE"} ${i.definition.slice(i.definition.lastIndexOf(" (") + 1)}`,
      })),
      ...(checksBy.get(key) ?? []).map(([, , check, clause, enforced]): ConstraintMeta => {
        const text = mariadb ? `(${clause})` : tidy(clause!);
        return { name: check!, type: "check", columns: columns.filter((c) => text.includes(ticked(c.name))).map((c) => c.name), definition: `CHECK ${text}${enforced === "NO" ? " NOT ENFORCED" : ""}` };
      }),
      ...keys.map((k): ConstraintMeta => ({ name: k.name, type: "foreign", columns: k.sourceColumns, definition: k.definition })),
    ];
    return {
      id: source, schema, name, kind, comment: isView ? null : r[3] || null,
      rowEstimate: isView ? null : num(r[4]), sizeBytes: isView ? null : num(r[5]), indexBytes: isView ? null : num(r[6]), partitions,
      columns, primaryKey, indexes, constraints,
      junction: primaryKey.length >= 2 && keys.length === 2 && keys.every((k) => k.target && k.sourceColumns.every((c) => primaryKey.includes(c)))
        && primaryKey.every((c) => keys.some((k) => k.sourceColumns.includes(c))),
    };
  });

  return {
    engine: flavor.engine, version, database: home!, user: user!,
    sizeBytes: tables.reduce((n, t) => n + (t.sizeBytes ?? 0), 0),
    isReplica: isOn(readOnly), capturedAt: new Date().toISOString(),
    schemas: schemas.map((name) => ({ name, comment: null })),
    tables, relations,
    dependencies: [...new Map(views.flatMap(([viewSchema, view, schema, name]) => {
      const source = idOf.get(at(viewSchema, view)), target = idOf.get(at(schema, name));
      return source && target ? [[`${source} ${target}`, { source, target }] as const] : [];
    })).values()],
    siblings: siblings.map(([name, size]) => ({ name: name!, sizeBytes: num(size), current: name === home })),
  };
}
