import { checkMongo, MONGO_TYPE, MONGO_TYPES, mongoScript } from "./design-mongo";
import type { DatabaseSnapshot, ReferentialAction, TableMeta } from "./metadata";
import { dialectOf, qualified, quoteIdent, SQLITE_SCHEMA, type Dialect } from "./sql";

export type DraftColumn = { id: string; name: string; type: string; nullable: boolean; primary: boolean; unique: boolean; default: string; /** Already in the database, so it can't be edited here. */ existing?: boolean };
export type DraftTable = { id: string; schema: string; name: string; x: number; y: number; columns: DraftColumn[]; existing?: boolean };
export type DraftRelation = { id: string; source: string; sourceColumn: string; target: string; targetColumn: string; onDelete: ReferentialAction; existing?: boolean };
export type Draft = { tables: DraftTable[]; relations: DraftRelation[] };

export const EMPTY_DRAFT: Draft = { tables: [], relations: [] };
export const ACTIONS: ReferentialAction[] = ["NO ACTION", "RESTRICT", "CASCADE", "SET NULL", "SET DEFAULT"];
/** InnoDB refuses SET DEFAULT, so it isn't offered there. */
export const actionsFor = (dialect: Dialect) => (dialect === "mysql" ? ACTIONS.filter((a) => a !== "SET DEFAULT") : ACTIONS);
const COMMON_TYPES: Record<Dialect, string[]> = {
  postgres: ["bigint", "integer", "uuid", "text", "varchar(255)", "boolean", "numeric(12,2)", "double precision", "date", "timestamptz", "jsonb", "text[]", "smallint", "bytea", "interval", "inet"],
  mysql: ["bigint unsigned", "int unsigned", "bigint", "int", "varchar(255)", "text", "tinyint(1)", "decimal(12,2)", "double", "date", "datetime", "timestamp", "json", "enum('a','b')", "char(36)", "binary(16)", "blob", "smallint"],
  sqlite: ["INTEGER", "TEXT", "REAL", "NUMERIC", "BLOB", "BOOLEAN", "DATE", "DATETIME", "DECIMAL(12,2)", "VARCHAR(255)", "JSON"],
  mongo: MONGO_TYPES,
};
/** Types to suggest. MariaDB has a few of its own on top of those it shares with MySQL. */
export function typesFor({ engine, version }: Pick<DatabaseSnapshot, "engine" | "version">): string[] {
  const types = COMMON_TYPES[dialectOf(engine)], [major, minor] = version.split(".").map(Number);
  if (engine !== "mariadb") return types;
  return [...types, ...(major > 10 || minor >= 7 ? ["uuid"] : []), "inet6"];
}
/** What a new column starts as. MySQL can't index text without a length, so it starts with a varchar. */
export const FIRST_TYPE: Record<Dialect, string> = { postgres: "text", mysql: "varchar(255)", sqlite: "TEXT", mongo: "string" };
const newId = () => crypto.randomUUID();

export const newColumn = (over: Partial<DraftColumn> = {}): DraftColumn => ({ id: newId(), name: "", type: "text", nullable: true, primary: false, unique: false, default: "", ...over });

/** How a table usually starts in each database: a number that counts up, and the moment a row was made. */
const FIRST_COLUMNS: Record<Dialect, { id: string; moment: string; now: string }> = {
  postgres: { id: "bigint", moment: "timestamptz", now: "now()" },
  mysql: { id: "bigint unsigned", moment: "datetime", now: "CURRENT_TIMESTAMP" },
  sqlite: { id: "INTEGER", moment: "DATETIME", now: "CURRENT_TIMESTAMP" },
  mongo: { id: "objectId", moment: "date", now: "" },
};
export const nowIn = (dialect: Dialect) => FIRST_COLUMNS[dialect].now;

export function newTable(draft: Draft, schema: string, at: { x: number; y: number }, dialect: Dialect = "postgres"): DraftTable {
  let n = 1;
  const base = dialect === "mongo" ? "new_collection" : "new_table";
  while (draft.tables.some((t) => t.name === (n === 1 ? base : `${base}_${n}`))) n++;
  const first = FIRST_COLUMNS[dialect];
  return {
    id: newId(), schema, name: n === 1 ? base : `${base}_${n}`, ...at,
    columns: [
      newColumn({ name: dialect === "mongo" ? "_id" : "id", type: first.id, nullable: false, primary: true }),
      newColumn({ name: "created_at", type: first.moment, nullable: false, default: first.now }),
    ],
  };
}

export function importTable(table: TableMeta, at: { x: number; y: number }): DraftTable {
  const unique = new Set(table.indexes.filter((i) => i.unique && !i.predicate && i.columns.length === 1).map((i) => i.columns[0]));
  return {
    id: table.id, schema: table.schema, name: table.name, ...at, existing: true,
    columns: table.columns.map((c) => ({ id: `${table.id}.${c.name}`, name: c.name, type: c.type, nullable: c.nullable, primary: table.primaryKey.includes(c.name), unique: unique.has(c.name), default: c.default ?? "", existing: true })),
  };
}

/** Foreign keys that already join two imported tables. */
export function importedRelations(snapshot: DatabaseSnapshot, draft: Draft): DraftRelation[] {
  const here = new Set(draft.tables.filter((t) => t.existing).map((t) => t.id));
  const known = new Set(draft.relations.map((r) => r.id));
  return snapshot.relations.filter((r) => here.has(r.source) && here.has(r.target) && !known.has(r.id))
    .map((r) => ({ id: r.id, source: r.source, sourceColumn: `${r.source}.${r.sourceColumns[0]}`, target: r.target, targetColumn: `${r.target}.${r.targetColumns[0]}`, onDelete: r.onDelete, existing: true }));
}

const singular = (name: string) => (/ies$/.test(name) ? name.replace(/ies$/, "y") : /(ss|us|is)$/.test(name) ? name : name.replace(/(ch|sh|x|z|ss)es$/, "$1").replace(/s$/, ""));

/** Types a foreign key column should use to point at this one. */
export const referenceType = (type: string) => type.replace(/^bigserial$/i, "bigint").replace(/^serial$/i, "integer").replace(/^smallserial$/i, "smallint");

/** Adds a column that points at another table's key. */
export function addReference(draft: Draft, sourceId: string, targetId: string): Draft {
  const source = draft.tables.find((t) => t.id === sourceId), target = draft.tables.find((t) => t.id === targetId);
  const key = target?.columns.find((c) => c.primary) ?? target?.columns.find((c) => c.unique);
  if (!source || !target || !key) return draft;
  // MongoDB calls every key _id. The new name follows the style of the others: customer_id or customerId.
  const camel = key.name === "_id" && draft.tables.some((t) => t.columns.some((c) => /[a-z]Id$/.test(c.name)));
  const base = camel ? `${singular(target.name)}Id` : key.name === "id" || key.name === "_id" ? `${singular(target.name)}_id` : key.name;
  let name = sourceId !== targetId ? base : camel ? `parent${base.charAt(0).toUpperCase()}${base.slice(1)}` : `parent_${base}`;
  for (let n = 2; source.columns.some((c) => c.name === name); n++) name = `${base}_${n}`;
  const column = newColumn({ name, type: referenceType(key.type), nullable: Boolean(source.existing) || sourceId === targetId });
  return {
    tables: draft.tables.map((t) => (t.id === sourceId ? { ...t, columns: [...t.columns, column] } : t)),
    relations: [...draft.relations, { id: newId(), source: sourceId, sourceColumn: column.id, target: targetId, targetColumn: key.id, onDelete: "NO ACTION" }],
  };
}

/** Draws a relation between two chosen columns and lines up the type when it can. */
export function connect(draft: Draft, source: { table: string; column: string }, target: { table: string; column: string }, dialect: Dialect = "postgres"): Draft {
  const find = (at: { table: string; column: string }) => draft.tables.find((t) => t.id === at.table)?.columns.find((c) => c.id === at.column);
  let [from, to] = [source, target];
  // Dragged from the key to the column that refers to it: turn it round.
  if (find(from)?.primary && !find(to)?.primary) [from, to] = [to, from];
  const a = find(from), b = find(to);
  if (!a || !b || a.id === b.id || draft.relations.some((r) => r.sourceColumn === a.id && r.targetColumn === b.id)) return draft;
  return {
    tables: draft.tables.map((t) => (t.id !== from.table ? t : { ...t, columns: t.columns.map((c) => (c.id === a.id && !c.existing ? { ...c, type: dialect === "mongo" && a.type.endsWith("[]") ? `${b.type}[]` : referenceType(b.type) } : c)) })),
    relations: [...draft.relations, { id: newId(), source: from.table, sourceColumn: a.id, target: to.table, targetColumn: b.id, onDelete: "NO ACTION" }],
  };
}

export type Problem = { tableId: string | null; text: string };

const VALID_TYPE: Record<Dialect, RegExp> = {
  postgres: /^[\w\s(),."[\]]+$/,
  mysql: /^(?:[\w\s(),.]+|(?:enum|set)\s*\(\s*'(?:[^'\\;]|'')*'(?:\s*,\s*'(?:[^'\\;]|'')*')*\s*\))$/i,
  sqlite: /^[a-z_][\w ]*(?:\(\s*\d+\s*(?:,\s*\d+\s*)?\))?$/i,
  mongo: MONGO_TYPE,
};
/** Types without a fixed size: MySQL can't make them a key or give them a plain default. */
const LONG_TYPE = /^(tiny|medium|long)?(text|blob)\b|^json\b/i;
/** What MySQL compares when it checks a foreign key: the base type and its sign, not a display width. */
const keyType = (type: string) => {
  const t = type.trim().toLowerCase().replace(/\binteger\b/, "int");
  if (/^(tiny|small|medium|big)?int\b/.test(t)) return t.replace(/\(\d+\)/, "").replace(/\s+/g, " ").replace(/ zerofill/, "");
  return /^(var)?char\b/.test(t) ? "text" : t.replace(/\s+/g, "");
};

/** Defaults SQLite takes as they are. Everything else goes in brackets. */
const SQLITE_CONSTANT = /^(?:'(?:[^']|'')*'|[+-]?\d+(?:\.\d+)?|x'(?:[0-9a-f]{2})*'|null|true|false)$/i;
const SQLITE_DEFAULT = /^(?:current_(?:timestamp|date|time)|\(.*\))$/i;

/** What SQLite can't do to a table that already has rows, and what it calls the same name. */
function checkSqlite(draft: Draft, snapshot: DatabaseSnapshot): Problem[] {
  const out: Problem[] = [];
  const pointing = new Map(draft.relations.filter((r) => !r.existing).map((r) => [r.sourceColumn, r]));
  // Tables and indexes share their names.
  const indexes = new Set(snapshot.tables.flatMap((t) => t.indexes.map((i) => i.name.toLowerCase())));
  for (const t of draft.tables) {
    const say = (text: string) => out.push({ tableId: t.id, text });
    if (/^sqlite_/i.test(t.name)) say(`${t.name} can't be used: SQLite keeps names that start with sqlite_ for itself.`);
    if (t.schema.trim() && t.schema !== SQLITE_SCHEMA) say(`${t.name} must be in the schema main, the only one in a SQLite file.`);
    if (!t.existing && indexes.has(t.name.toLowerCase())) say(`An index is already named ${t.name}, and a table can't have the same name.`);
    if (!t.existing) continue;
    for (const c of t.columns) {
      const label = `${t.name}.${c.name || "column"}`, value = c.default.trim(), relation = pointing.get(c.id);
      if (c.existing) {
        if (relation) say(`${label} is already in the database, and SQLite can't add a foreign key to it. Add a new column instead.`);
      } else if (relation) {
        if (!c.nullable || (value && !/^null$/i.test(value))) say(`${label} is a new foreign key on rows that are already there, so it has to start out empty: optional and without a default.`);
      } else if (value && !SQLITE_CONSTANT.test(value)) say(`${label} is new, and SQLite fills the rows that are already there only with a fixed value. ${value} has to be worked out.`);
      else if (!c.nullable && /^null$/i.test(value)) say(`${label} is new and required, so it needs a default for the rows that are already there.`);
    }
  }
  return out;
}

export function checkDraft(draft: Draft, snapshot: DatabaseSnapshot): Problem[] {
  const out: Problem[] = [];
  const dialect = dialectOf(snapshot.engine);
  if (dialect === "mongo") return checkMongo(draft, snapshot);
  // SQLite reads Orders and orders as one name, and has no other schema to tell people about.
  const same = (name: string) => (dialect === "sqlite" ? name.toLowerCase() : name);
  const called = (t: DraftTable) => (dialect === "sqlite" ? t.name : `${t.schema}.${t.name}`);
  const live = new Set(snapshot.tables.map((t) => same(t.id)));
  const names = new Map<string, number>();
  const at = (t: DraftTable) => same(`${t.schema}.${t.name}`);
  for (const t of draft.tables) names.set(at(t), (names.get(at(t)) ?? 0) + 1);
  for (const t of draft.tables) {
    const label = t.name || "A table";
    const say = (text: string) => out.push({ tableId: t.id, text });
    if (!t.name.trim()) say("A table has no name.");
    if (!t.schema.trim()) say(`${label} has no schema.`);
    if (names.get(at(t))! > 1) say(`Two tables are named ${called(t)}.`);
    if (!t.existing && live.has(at(t))) say(`${called(t)} already exists in the database.`);
    if (!t.columns.length) say(`${label} has no columns.`);
    if (!t.existing && t.columns.length && !t.columns.some((c) => c.primary)) say(`${label} has no primary key.`);
    const seen = new Set<string>();
    for (const c of t.columns) {
      if (!c.name.trim()) say(`${label} has a column without a name.`);
      else if (seen.has(same(c.name))) say(`${label} has two columns named ${c.name}.`);
      seen.add(same(c.name));
      if (!c.existing && !VALID_TYPE[dialect].test(c.type.trim())) say(`${label}.${c.name || "column"} needs a valid type.`);
      if (dialect === "mysql" && !c.existing && (c.primary || c.unique) && LONG_TYPE.test(c.type.trim())) say(`${label}.${c.name || "column"} is ${c.type.trim()}, which can't be a key. Use a type with a length, such as varchar(255).`);
      if (/;|--|\/\*/.test(c.default)) say(`The default of ${label}.${c.name} can't contain ; or a comment.`);
      if (t.existing && !c.existing && !c.nullable && !c.default.trim()) say(`${label}.${c.name} is new and required, so it needs a default for the rows that are already there.`);
    }
  }
  const column = new Map(draft.tables.flatMap((t) => t.columns.map((c) => [c.id, { t, c }] as const)));
  for (const r of draft.relations) {
    const from = column.get(r.sourceColumn), to = column.get(r.targetColumn);
    if (!from || !to || r.existing) continue;
    const single = to.c.unique || (to.c.primary && to.t.columns.filter((c) => c.primary).length === 1);
    if (!single) out.push({ tableId: to.t.id, text: `${from.t.name}.${from.c.name} points to ${to.t.name}.${to.c.name}, which must be a primary key or unique.` });
    if (dialect === "mysql" && keyType(from.c.type) !== keyType(to.c.type)) out.push({ tableId: from.t.id, text: `${from.t.name}.${from.c.name} is ${from.c.type}, but ${to.t.name}.${to.c.name} is ${to.c.type}. They must be the same type.` });
    if (r.onDelete === "SET NULL" && !from.c.nullable) out.push({ tableId: from.t.id, text: `${from.t.name}.${from.c.name} is required, so it can't be set to NULL when its ${to.t.name} row is deleted.` });
  }
  return dialect === "sqlite" ? [...out, ...checkSqlite(draft, snapshot)] : out;
}

const PLAIN_DEFAULT = /^(?:'(?:[^'\\]|''|\\.)*'|[+-]?\d+(?:\.\d+)?|null|true|false|b'[01]+'|(?:current_timestamp|now|localtime|localtimestamp)(?:\(\d*\))?(?:\s+on\s+update\s+.+)?|\(.*\))$/i;
/** MySQL wants brackets around a default that has to be worked out, and around any default of a long type. */
const mysqlDefault = (c: DraftColumn) => {
  const value = c.default.trim();
  return PLAIN_DEFAULT.test(value) && !(LONG_TYPE.test(c.type.trim()) && !/^(\(|null$)/i.test(value)) ? value : `(${value})`;
};

/**
 * SQLite can't add a foreign key to a table later, so every key is written with its column. The table it
 * points to may come later: SQLite only looks for it when rows are written.
 */
function sqliteSql(draft: Draft, snapshot: DatabaseSnapshot): string {
  const out: string[] = [], after: string[] = [];
  const ident = (name: string) => quoteIdent(name, "sqlite");
  const tables = new Map(draft.tables.map((t) => [t.id, t]));
  const taken = new Set([...draft.tables.map((t) => t.name), ...snapshot.tables.flatMap((t) => [t.name, ...t.indexes.map((i) => i.name)])].map((n) => n.toLowerCase()));
  const index = (t: DraftTable, c: DraftColumn, unique: boolean) => {
    const base = `${t.name}_${c.name}_${unique ? "key" : "idx"}`;
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base}_${n}`;
    taken.add(name.toLowerCase());
    after.push(`CREATE ${unique ? "UNIQUE " : ""}INDEX ${ident(name)} ON ${ident(t.name)} (${ident(c.name)});`);
  };
  const define = (t: DraftTable, c: DraftColumn, soloKey: boolean) => {
    const type = c.type.trim(), value = c.default.trim(), key = c.primary && soloKey;
    const links = draft.relations.filter((r) => !r.existing && r.sourceColumn === c.id).flatMap((r) => {
      const target = tables.get(r.target), to = target?.columns.find((x) => x.id === r.targetColumn);
      return target && to ? [`REFERENCES ${ident(target.name)} (${ident(to.name)})${r.onDelete === "NO ACTION" ? "" : ` ON DELETE ${r.onDelete}`}`] : [];
    });
    if (links.length && !c.unique && t.columns.find((x) => x.primary)?.id !== c.id) index(t, c, false);
    return [
      // A single INTEGER key counts up by itself. Any other key accepts NULL unless told not to.
      ident(c.name), type, (c.primary ? !(key && /^integer$/i.test(type)) : !c.nullable) && "NOT NULL",
      value && `DEFAULT ${SQLITE_CONSTANT.test(value) || SQLITE_DEFAULT.test(value) ? value : `(${value})`}`,
      key && "PRIMARY KEY", c.unique && !c.primary && !t.existing && "UNIQUE", ...links,
    ].filter(Boolean).join(" ");
  };
  for (const t of draft.tables) {
    if (t.existing) {
      for (const c of t.columns.filter((c) => !c.existing)) {
        out.push(`ALTER TABLE ${ident(t.name)}\n  ADD COLUMN ${define(t, { ...c, primary: false }, false)};`);
        if (c.unique) index(t, c, true);
      }
      continue;
    }
    const keys = t.columns.filter((c) => c.primary);
    const lines = t.columns.map((c) => `  ${define(t, c, keys.length === 1)}`);
    if (keys.length > 1) lines.push(`  PRIMARY KEY (${keys.map((c) => ident(c.name)).join(", ")})`);
    out.push(`CREATE TABLE ${ident(t.name)} (\n${lines.join(",\n")}\n);`);
  }
  return [...out, ...after].join("\n\n");
}

/** Only what's new: existing tables get ALTER statements, never a second CREATE. */
export function draftSql(draft: Draft, snapshot: DatabaseSnapshot): string {
  const out: string[] = [];
  const dialect = dialectOf(snapshot.engine), mysql = dialect === "mysql";
  if (dialect === "sqlite") return sqliteSql(draft, snapshot);
  if (dialect === "mongo") return mongoScript(draft, snapshot);
  const ident = (name: string) => quoteIdent(name, dialect);
  const place = (t: DraftTable) => qualified(t.schema, t.name, dialect);
  // Databases the app isn't showing are still there, so they must not be created again.
  const existing = new Set([...snapshot.schemas, ...(mysql ? snapshot.siblings : [])].map((s) => s.name));
  const fresh = draft.tables.filter((t) => !t.existing);
  const define = (c: DraftColumn, soloKey: boolean) => {
    const whole = mysql ? /^(tiny|small|medium|big)?int(eger)?(\s*\(\d+\))?(\s+unsigned)?$/i : /^(bigint|integer|smallint)$/i;
    const identity = c.primary && soloKey && whole.test(c.type.trim()) && !c.default.trim() && !draft.relations.some((r) => r.sourceColumn === c.id);
    return [ident(c.name), c.type.trim(), identity && (mysql ? "AUTO_INCREMENT" : "GENERATED ALWAYS AS IDENTITY"), c.default.trim() && `DEFAULT ${mysql ? mysqlDefault(c) : c.default.trim()}`, !c.nullable && !c.primary && "NOT NULL", c.primary && soloKey && "PRIMARY KEY", c.unique && !c.primary && "UNIQUE"].filter(Boolean).join(" ");
  };
  for (const schema of new Set(fresh.map((t) => t.schema))) if (!existing.has(schema)) out.push(`CREATE ${mysql ? "DATABASE" : "SCHEMA"} ${ident(schema)};`);
  for (const t of fresh) {
    const keys = t.columns.filter((c) => c.primary);
    const lines = t.columns.map((c) => `  ${define(c, keys.length === 1)}`);
    if (keys.length > 1) lines.push(`  PRIMARY KEY (${keys.map((c) => ident(c.name)).join(", ")})`);
    out.push(`CREATE TABLE ${place(t)} (\n${lines.join(",\n")}\n);`);
  }
  for (const t of draft.tables.filter((t) => t.existing)) {
    for (const c of t.columns.filter((c) => !c.existing)) out.push(`ALTER TABLE ${place(t)}\n  ADD COLUMN ${define({ ...c, primary: false }, false)};`);
  }
  const tables = new Map(draft.tables.map((t) => [t.id, t]));
  // Foreign keys come last, so tables can refer to each other in any order.
  for (const r of draft.relations.filter((r) => !r.existing)) {
    const source = tables.get(r.source), target = tables.get(r.target);
    const a = source?.columns.find((c) => c.id === r.sourceColumn), b = target?.columns.find((c) => c.id === r.targetColumn);
    if (!source || !target || !a || !b) continue;
    out.push(`ALTER TABLE ${place(source)}\n  ADD FOREIGN KEY (${ident(a.name)}) REFERENCES ${place(target)} (${ident(b.name)})${r.onDelete === "NO ACTION" ? "" : ` ON DELETE ${r.onDelete}`};`);
    // MySQL adds this index by itself.
    if (!mysql && !a.unique && !(a.primary && source.columns.find((c) => c.primary)?.id === a.id)) out.push(`CREATE INDEX ON ${place(source)} (${ident(a.name)});`);
  }
  return out.join("\n\n");
}
