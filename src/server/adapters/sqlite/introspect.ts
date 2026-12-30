import "server-only";
import type { Cell } from "@/shared/browse";
import type { ColumnMeta, ConstraintMeta, DatabaseSnapshot, IndexMeta, ReferentialAction, RelationMeta, TableMeta } from "@/shared/metadata";
import { tableId } from "@/shared/metadata";
import { quoteIdent, quoteText, SQLITE_SCHEMA } from "@/shared/sql";
import { readIndex, readSources, readTable, viewQuery, type TableDdl } from "./ddl";
import type { SqliteSession } from "./executor";
import { typeFamily } from "./values";

const id = (name: string) => tableId(SQLITE_SCHEMA, name);
const text = (value: string) => quoteText(value, "sqlite");
const idents = (names: string[]) => names.map((n) => quoteIdent(n, "sqlite")).join(", ");
const key = (names: string[]) => names.map((n) => n.toLowerCase()).join("\0");

/** Counting stops here. Beyond it the grid says "about". */
const COUNT_CAP = 200_001;
/** Rows looked at to learn what a column holds. */
const SAMPLE = 50;

type Entry = { type: string; name: string; table: string; sql: string | null };
type Listed = { name: string; kind: "table" | "view" | "virtual"; withoutRowid: boolean };

/** How many rows a table is likely to have when it's too large to count. */
async function estimate(s: SqliteSession, table: Listed, columns: ColumnMeta[], analyzed: Map<string, number>): Promise<number> {
  const name = quoteIdent(table.name, "sqlite");
  if (analyzed.has(table.name)) return Math.max(COUNT_CAP, analyzed.get(table.name)!);
  // Row numbers mostly run without gaps, and the first and last are found at once.
  const hidden = ["rowid", "_rowid_", "oid"].find((n) => !columns.some((c) => c.name.toLowerCase() === n));
  if (table.withoutRowid || !hidden) return COUNT_CAP;
  const [[span]] = await s.query(`SELECT (SELECT max(${hidden}) FROM ${name}) - (SELECT min(${hidden}) FROM ${name}) + 1`);
  return Math.max(COUNT_CAP, Number(span));
}

const EPOCH_NAME = /(?:_at|At|_on|_date|Date|_time|Time|timestamp)$/;

/** Dates and JSON have no type of their own in SQLite, so a few rows are asked what a column is used for. */
function lookInside(table: Listed, columns: ColumnMeta[]): { sql: string; learn: (row: Cell[]) => void } | null {
  const asks: { column: ColumnMeta; about: "text" | "date" | "count" }[] = [];
  for (const column of columns) {
    if (column.family === "text") asks.push({ column, about: "text" });
    else if (column.family === "datetime" && !/^time\b/i.test(column.type)) asks.push({ column, about: "date" });
    else if (column.family === "number" && /int/i.test(column.type) && EPOCH_NAME.test(column.name)) asks.push({ column, about: "count" });
  }
  if (!asks.length) return null;
  const inner = asks.map(({ column }, i) => { const c = quoteIdent(column.name, "sqlite"); return `CASE WHEN typeof(${c}) = 'text' AND length(${c}) > 100000 THEN NULL ELSE ${c} END AS c${i}`; });
  const outer = asks.map(({ about }, i) => about === "text"
    ? `min(typeof(c${i}) = 'text' AND c${i} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]*' AND julianday(c${i}) IS NOT NULL) FILTER (WHERE c${i} IS NOT NULL), min(typeof(c${i}) = 'text' AND substr(ltrim(c${i}), 1, 1) IN ('{', '[') AND json_valid(c${i})) FILTER (WHERE c${i} IS NOT NULL)`
    : `min(typeof(c${i}) = 'integer') FILTER (WHERE c${i} IS NOT NULL), min(abs(c${i})) FILTER (WHERE typeof(c${i}) = 'integer')`);
  const sql = `SELECT ${outer.join(", ")} FROM (SELECT ${inner.join(", ")} FROM ${quoteIdent(table.name, "sqlite")} LIMIT ${SAMPLE})`;
  return { sql, learn: (row) => asks.forEach(({ column, about }, i) => {
    const [a, b] = row.slice(i * 2, i * 2 + 2);
    if (about === "text") {
      if (a === "1") column.family = "datetime";
      else if (b === "1") column.family = "json";
    } else if (a === "1" && b !== null) {
      // From 1973 on, a count of seconds has nine digits or more. One of milliseconds has twelve.
      const least = Number(b);
      if (about === "date" || least >= 1e8) {
        column.epoch = least >= 1e11 ? "ms" : "s";
        column.family = "datetime";
      }
    }
  }) };
}

const generatedAs = (hidden: string): ColumnMeta["generated"] => (hidden === "2" ? "virtual" : hidden === "3" ? "stored" : null);

/** Measuring tables and indexes reads the head of every page, so a huge file goes without. */
const SIZE_CAP = 512 * 1024 * 1024;

export async function introspectSqlite(s: SqliteSession, version: string, siblings: DatabaseSnapshot["siblings"]): Promise<DatabaseSnapshot> {
  const entries: Entry[] = (await s.query("SELECT type, name, tbl_name, sql FROM sqlite_schema")).map(([type, name, table, sql]) => ({ type: type!, name: name!, table: table!, sql }));
  const sqlOf = new Map(entries.map((e) => [`${e.type}:${e.name}`, e.sql]));
  const listed: Listed[] = (await s.query("SELECT name, type, wr FROM pragma_table_list WHERE schema = 'main' AND type <> 'shadow' AND name NOT LIKE 'sqlite|_%' ESCAPE '|' ORDER BY name COLLATE NOCASE"))
    .map(([name, kind, wr]) => ({ name: name!, kind: kind as Listed["kind"], withoutRowid: wr === "1" }));

  const analyzed = new Map<string, number>();
  if (entries.some((e) => e.name === "sqlite_stat1")) {
    for (const [table, stat] of await s.query("SELECT tbl, stat FROM sqlite_stat1")) analyzed.set(table!, Math.max(analyzed.get(table!) ?? 0, parseInt(stat ?? "", 10) || 0));
  }
  const sizes = new Map<string, number>();
  if (s.file.sizeBytes <= SIZE_CAP) for (const [name, size] of await s.query("SELECT name, pgsize FROM dbstat WHERE aggregate = TRUE")) sizes.set(name!, Number(size));

  // A view can name a table that's gone, and a virtual table can need an extension the app doesn't have. The rest still opens.
  const ask = async <T>(items: T[], sql: (item: T) => string) => new Map((await s.batch(items.map(sql))).map((rows, i) => [items[i], rows ?? []] as const));
  const stored = listed.filter((t) => t.kind !== "view");
  const columnsOf = await ask(listed, (t) => `SELECT cid, name, type, "notnull", dflt_value, pk, hidden FROM pragma_table_xinfo(${text(t.name)})`);
  const keysOf = await ask(stored, (t) => `SELECT id, "from", "to", "table", on_update, on_delete FROM pragma_foreign_key_list(${text(t.name)}) ORDER BY id DESC, seq`);
  const indexesOf = await ask(stored, (t) => `SELECT name, "unique", origin FROM pragma_index_list(${text(t.name)}) ORDER BY seq DESC`);
  const partsOf = await ask([...indexesOf.values()].flatMap((list) => list.map((i) => i[0]!)), (name) => `SELECT name, "desc" FROM pragma_index_xinfo(${text(name)}) WHERE key = 1 ORDER BY seqno`);
  const countOf = await ask(stored, (t) => `SELECT count(*) FROM (SELECT 1 FROM ${quoteIdent(t.name, "sqlite")} LIMIT ${COUNT_CAP})`);

  const tables: TableMeta[] = [];
  const ddl = new Map<string, TableDdl>();
  const looks: NonNullable<ReturnType<typeof lookInside>>[] = [];
  for (const t of listed) {
    const view = t.kind === "view";
    const found = columnsOf.get(t)!;
    const shown = found.filter((c) => c[6] !== "1");
    const written = view ? null : readTable(sqlOf.get(`table:${t.name}`) ?? "", shown.map((c) => c[1]!));
    if (written) ddl.set(t.name, written);
    const primary = found.filter((c) => Number(c[5]) > 0).sort((a, b) => Number(a[5]) - Number(b[5])).map((c) => c[1]!);
    // INTEGER PRIMARY KEY is another name for the row's own number.
    const rowNumber = !view && !t.withoutRowid && primary.length === 1 && shown.some((c) => c[1] === primary[0] && /^integer$/i.test(c[2]!)) ? primary[0] : null;
    const columns = shown.map(([, name, type, notNull, fallback, , hidden], i): ColumnMeta => {
      const choices = written?.choices.get(name!) ?? null, family = typeFamily(type!);
      return {
        name: name!, position: i + 1, type: type || "any", family: choices && family === "text" ? "enum" : family,
        nullable: notNull !== "1" && name !== rowNumber && !(t.withoutRowid && primary.includes(name!)), default: fallback, generated: generatedAs(hidden!),
        identity: name === rowNumber, enumValues: choices, comment: null,
      };
    });
    let rowEstimate: number | null = null;
    const counted = countOf.get(t)?.[0]?.[0];
    if (columns.length && counted) {
      rowEstimate = Number(counted) < COUNT_CAP ? Number(counted) : await estimate(s, t, columns, analyzed);
      const look = rowEstimate ? lookInside(t, columns) : null;
      if (look) looks.push(look);
    }

    const indexes: IndexMeta[] = [];
    if (!view) {
      for (const [name, unique, origin] of indexesOf.get(t)!) {
        const sql = sqlOf.get(`index:${name}`) ?? null, own = sql ? readIndex(sql) : null;
        const fields = partsOf.get(name!)!.map(([column, desc], i) => ({ name: column ?? own?.columns[i] ?? "expression", desc: desc === "1", bare: column !== null }));
        const list = fields.map((f) => `${f.bare ? quoteIdent(f.name, "sqlite") : f.name}${f.desc ? " DESC" : ""}`).join(", ");
        indexes.push({
          name: name!, method: "btree", columns: fields.map((f) => f.name), unique: unique === "1", primary: origin === "pk", valid: true, predicate: own?.predicate ?? null,
          definition: sql ?? `${origin === "pk" ? "PRIMARY KEY" : "UNIQUE"} (${list})`, sizeBytes: sizes.get(name!) ?? null, scans: null,
        });
      }
    }
    const constraints: ConstraintMeta[] = [];
    const nameFor = (type: "primary" | "unique", on: string[]) => written?.keys.find((k) => k.type === type && key(k.columns) === key(on))?.name;
    if (primary.length) constraints.push({ name: nameFor("primary", primary) ?? `${t.name}_pkey`, type: "primary", columns: primary, definition: `PRIMARY KEY (${idents(primary)})` });
    for (const i of indexes) if (i.unique && !i.primary && !sqlOf.get(`index:${i.name}`)) constraints.push({ name: nameFor("unique", i.columns) ?? i.name, type: "unique", columns: i.columns, definition: `UNIQUE (${idents(i.columns)})` });
    written?.checks.forEach((c, n) => constraints.push({ name: c.name ?? `${t.name}_check${n ? n + 1 : ""}`, type: "check", columns: c.columns, definition: `CHECK (${c.expression})` }));

    const indexBytes = indexes.reduce((n, i) => n + (i.sizeBytes ?? 0), 0);
    const data = sizes.get(t.name);
    tables.push({
      id: id(t.name), schema: SQLITE_SCHEMA, name: t.name, kind: t.kind, comment: null, rowEstimate,
      sizeBytes: data === undefined ? null : data + indexBytes, indexBytes: data === undefined ? null : indexBytes, partitions: 0,
      columns, primaryKey: primary, indexes, constraints, junction: false,
    });
  }

  (await s.batch(looks.map((l) => l.sql))).forEach((rows, i) => { if (rows) looks[i].learn(rows[0]); });

  const byName = new Map(tables.map((t) => [t.name.toLowerCase(), t]));
  const relations: RelationMeta[] = [];
  for (const [listing, found] of keysOf) {
    const table = byName.get(listing.name.toLowerCase())!;
    const links = new Map<string, (string | null)[][]>();
    for (const row of found) links.set(row[0]!, [...(links.get(row[0]!) ?? []), row]);
    for (const [number, rows] of links) {
      const target = byName.get(rows[0][3]!.toLowerCase());
      // SQLite lets a key point to a table that doesn't exist.
      if (!target) continue;
      const real = (t: TableMeta, name: string) => t.columns.find((c) => c.name.toLowerCase() === name.toLowerCase())?.name;
      const from = rows.map((r) => real(table, r[1]!));
      const to = rows.map((r, i) => (r[2] ? real(target, r[2]) : target.primaryKey[i]));
      if (from.some((c) => !c) || to.some((c) => !c)) continue;
      const sourceColumns = from as string[], targetColumns = to as string[];
      const name = ddl.get(table.name)?.keys.find((k) => k.type === "foreign" && key(k.columns) === key(sourceColumns))?.name ?? `${table.name}_${sourceColumns.join("_")}_fkey`;
      const onUpdate = rows[0][4] as ReferentialAction, onDelete = rows[0][5] as ReferentialAction;
      const rule = (word: string, action: ReferentialAction) => (action === "NO ACTION" ? "" : ` ON ${word} ${action}`);
      const columns = new Set(sourceColumns);
      const covers = (list: string[]) => list.length >= columns.size && list.slice(0, columns.size).every((c) => columns.has(c));
      const unique = (list: string[]) => list.length > 0 && list.every((c) => columns.has(c));
      relations.push({
        id: `${table.id}.${name}.${number}`, name, source: table.id, sourceColumns, target: target.id, targetColumns,
        cardinality: unique(table.primaryKey) || table.indexes.some((i) => i.unique && !i.predicate && unique(i.columns)) ? "one-to-one" : "one-to-many",
        optional: table.columns.some((c) => c.nullable && columns.has(c.name)),
        onUpdate, onDelete,
        indexed: covers(table.primaryKey) || table.indexes.some((i) => !i.predicate && covers(i.columns)),
      });
      table.constraints.push({ name, type: "foreign", columns: sourceColumns, definition: `FOREIGN KEY (${idents(sourceColumns)}) REFERENCES ${quoteIdent(target.name, "sqlite")} (${idents(targetColumns)})${rule("DELETE", onDelete)}${rule("UPDATE", onUpdate)}` });
    }
    const own = relations.filter((r) => r.source === table.id), pk = table.primaryKey;
    table.junction = pk.length >= 2 && own.length === 2 && own.every((r) => r.sourceColumns.every((c) => pk.includes(c))) && pk.every((c) => own.some((r) => r.sourceColumns.includes(c)));
  }

  const dependencies = tables.filter((t) => t.kind === "view").flatMap((view) =>
    readSources(viewQuery(sqlOf.get(`view:${view.name}`) ?? "")).flatMap((name) => { const target = byName.get(name.toLowerCase()); return target && target !== view ? [{ source: view.id, target: target.id }] : []; }));

  return {
    engine: "sqlite", version, database: s.file.name, user: "", sizeBytes: s.file.sizeBytes, isReplica: false, capturedAt: new Date().toISOString(),
    schemas: [{ name: SQLITE_SCHEMA, comment: null }], tables, relations, dependencies, siblings,
  };
}
