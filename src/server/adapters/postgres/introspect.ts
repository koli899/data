import "server-only";
import {
  tableId, type ColumnMeta, type ConstraintMeta, type DatabaseSnapshot, type IndexMeta,
  type ReferentialAction, type RelationMeta, type TableKind, type TableMeta, type TypeFamily,
} from "@/shared/metadata";
import type { PgSession } from "./executor";

const USER_SCHEMA = "n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'";

/** Each query returns one JSON document, which avoids per-type parsing. */
const json = async <T>(session: PgSession, sql: string): Promise<T[]> =>
  JSON.parse((await session.query(`SELECT coalesce(json_agg(q), '[]')::text FROM (${sql}) q`)).rows[0][0] ?? "[]");

export function typeFamily(category: string, kind: string, name: string): TypeFamily {
  if (kind === "e") return "enum";
  if (category === "A") return "array";
  if (name === "uuid") return "uuid";
  if (name === "json" || name === "jsonb") return "json";
  if (name === "bytea") return "binary";
  if (category === "N") return "number";
  if (category === "B") return "boolean";
  if (category === "D" || category === "T") return "datetime";
  if (category === "S") return "text";
  return "other";
}

const KINDS: Record<string, TableKind> = { r: "table", p: "partitioned", v: "view", m: "matview", f: "foreign" };
const ACTIONS: Record<string, ReferentialAction> = { a: "NO ACTION", r: "RESTRICT", c: "CASCADE", n: "SET NULL", d: "SET DEFAULT" };
const CONSTRAINTS: Record<string, ConstraintMeta["type"]> = { p: "primary", u: "unique", c: "check", x: "exclude", f: "foreign" };

type RelRow = { oid: number; schema: string; name: string; kind: string; comment: string | null; estimate: number; live: number | null; size: number | null; index_size: number | null; partitions: number };
type ColRow = { rel: number; name: string; pos: number; type: string; cat: string; typ: string; typname: string; notnull: boolean; def: string | null; gen: string; identity: string; enums: string[] | null; comment: string | null };
type ConRow = { rel: number; name: string; type: string; cols: string[]; def: string; target: number | null; target_cols: string[] | null; upd: string; del: string };
type IdxRow = { rel: number; name: string; method: string; cols: string[]; unique: boolean; primary: boolean; valid: boolean; pred: string | null; def: string; size: number | null; scans: number | null };

export async function introspectPostgres(session: PgSession): Promise<DatabaseSnapshot> {
  const [info] = await json<{ db: string; usr: string; version: string; replica: boolean }>(
    session,
    "SELECT current_database() AS db, current_user AS usr, current_setting('server_version') AS version, pg_is_in_recovery() AS replica",
  );
  const siblings = await json<{ name: string; size: number | null; current: boolean }>(session, `
    SELECT datname AS name, datname = current_database() AS current,
           CASE WHEN has_database_privilege(oid, 'CONNECT') THEN pg_database_size(oid) END AS size
    FROM pg_database WHERE datallowconn AND NOT datistemplate AND has_database_privilege(oid, 'CONNECT') ORDER BY datname`);
  const schemas = await json<{ name: string; comment: string | null }>(session, `
    SELECT n.nspname AS name, nullif(obj_description(n.oid, 'pg_namespace'), 'standard public schema') AS comment
    FROM pg_namespace n WHERE ${USER_SCHEMA} AND has_schema_privilege(n.oid, 'USAGE') ORDER BY n.nspname = 'public' DESC, lower(n.nspname)`);

  // Partitions are folded into their parent: one logical table, summed sizes.
  const rels = await json<RelRow>(session, `
    WITH RECURSIVE tree AS (
      SELECT i.inhparent AS root, i.inhrelid AS leaf FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhparent AND c.relkind = 'p'
      UNION SELECT t.root, i.inhrelid FROM tree t JOIN pg_inherits i ON i.inhparent = t.leaf
    ), parts AS (
      SELECT t.root, count(*) FILTER (WHERE c.relkind <> 'p') AS n, sum(pg_total_relation_size(c.oid)) AS size,
             sum(pg_indexes_size(c.oid)) AS index_size, sum(greatest(c.reltuples, 0)) AS est
      FROM tree t JOIN pg_class c ON c.oid = t.leaf GROUP BY t.root
    )
    SELECT c.oid::int8 AS oid, n.nspname AS schema, c.relname AS name, c.relkind AS kind, obj_description(c.oid, 'pg_class') AS comment,
           CASE WHEN c.relkind = 'p' THEN coalesce(p.est, 0) ELSE c.reltuples END AS estimate,
           s.n_live_tup AS live,
           CASE WHEN c.relkind IN ('v','f') THEN NULL WHEN c.relkind = 'p' THEN coalesce(p.size, 0) ELSE pg_total_relation_size(c.oid) END AS size,
           CASE WHEN c.relkind IN ('v','f') THEN NULL WHEN c.relkind = 'p' THEN coalesce(p.index_size, 0) ELSE pg_indexes_size(c.oid) END AS index_size,
           coalesce(p.n, 0) AS partitions
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN parts p ON p.root = c.oid LEFT JOIN pg_stat_all_tables s ON s.relid = c.oid
    WHERE c.relkind IN ('r','p','v','m','f') AND NOT c.relispartition AND ${USER_SCHEMA} AND has_schema_privilege(n.oid, 'USAGE')
    ORDER BY n.nspname, c.relname`);

  const cols = await json<ColRow>(session, `
    SELECT a.attrelid::int8 AS rel, a.attname AS name, a.attnum AS pos, format_type(a.atttypid, a.atttypmod) AS type,
           b.typcategory AS cat, b.typtype AS typ, b.typname AS typname, a.attnotnull OR t.typnotnull AS notnull,
           pg_get_expr(d.adbin, d.adrelid) AS def, a.attgenerated AS gen, a.attidentity AS identity,
           CASE WHEN b.typtype = 'e' THEN (SELECT json_agg(e.enumlabel ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = b.oid) END AS enums,
           col_description(a.attrelid, a.attnum) AS comment
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_type t ON t.oid = a.atttypid JOIN pg_type b ON b.oid = CASE WHEN t.typtype = 'd' THEN t.typbasetype ELSE t.oid END
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attnum > 0 AND NOT a.attisdropped AND c.relkind IN ('r','p','v','m','f') AND NOT c.relispartition AND ${USER_SCHEMA}
    ORDER BY a.attrelid, a.attnum`);

  const cons = await json<ConRow>(session, `
    SELECT k.conrelid::int8 AS rel, k.conname AS name, k.contype AS type, pg_get_constraintdef(k.oid, true) AS def,
           (SELECT coalesce(json_agg(a.attname ORDER BY u.ord), '[]') FROM unnest(k.conkey) WITH ORDINALITY u(num, ord)
              JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = u.num) AS cols,
           nullif(k.confrelid, 0)::int8 AS target,
           (SELECT json_agg(a.attname ORDER BY u.ord) FROM unnest(k.confkey) WITH ORDINALITY u(num, ord)
              JOIN pg_attribute a ON a.attrelid = k.confrelid AND a.attnum = u.num) AS target_cols,
           k.confupdtype AS upd, k.confdeltype AS del
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE k.contype IN ('p','u','f','c','x') AND NOT c.relispartition AND ${USER_SCHEMA} ORDER BY k.conname`);

  const idxs = await json<IdxRow>(session, `
    SELECT i.indrelid::int8 AS rel, x.relname AS name, m.amname AS method, i.indisunique AS "unique", i.indisprimary AS "primary", i.indisvalid AS valid,
           pg_get_expr(i.indpred, i.indrelid, true) AS pred, pg_get_indexdef(i.indexrelid) AS def,
           CASE WHEN x.relkind = 'i' THEN pg_relation_size(x.oid) END AS size, s.idx_scan AS scans,
           (SELECT json_agg(coalesce(a.attname::text, pg_get_indexdef(i.indexrelid, g.ord, true)) ORDER BY g.ord)
              FROM generate_series(1, i.indnkeyatts) g(ord)
              LEFT JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[g.ord - 1] AND a.attnum > 0) AS cols
    FROM pg_index i JOIN pg_class x ON x.oid = i.indexrelid JOIN pg_am m ON m.oid = x.relam
    JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_stat_all_indexes s ON s.indexrelid = i.indexrelid
    WHERE NOT c.relispartition AND ${USER_SCHEMA} ORDER BY i.indisprimary DESC, x.relname`);

  const deps = await json<{ source: number; target: number }>(session, `
    SELECT DISTINCT r.ev_class::int8 AS source, d.refobjid::int8 AS target
    FROM pg_depend d JOIN pg_rewrite r ON r.oid = d.objid
    WHERE d.classid = 'pg_rewrite'::regclass AND d.refclassid = 'pg_class'::regclass AND d.refobjid <> r.ev_class`);

  const group = <T extends { rel: number }>(rows: T[]) => {
    const map = new Map<number, T[]>();
    for (const row of rows) (map.get(row.rel) ?? map.set(row.rel, []).get(row.rel)!).push(row);
    return map;
  };
  const colsBy = group(cols), consBy = group(cons), idxsBy = group(idxs);
  const idByOid = new Map(rels.map((r) => [r.oid, tableId(r.schema, r.name)]));

  const tables = rels.map((r): TableMeta => {
    const constraints = consBy.get(r.oid) ?? [];
    const primaryKey = constraints.find((c) => c.type === "p")?.cols ?? [];
    const kind = KINDS[r.kind];
    const fks = constraints.filter((c) => c.type === "f");
    return {
      id: tableId(r.schema, r.name),
      schema: r.schema,
      name: r.name,
      kind,
      comment: r.comment,
      // reltuples is -1 until the first ANALYZE; the stats collector may know better.
      rowEstimate: kind === "view" ? null : r.estimate >= 0 ? Math.round(r.estimate) : r.live || null,
      sizeBytes: r.size,
      indexBytes: r.index_size,
      partitions: r.partitions,
      columns: (colsBy.get(r.oid) ?? []).map((c): ColumnMeta => ({
        name: c.name, position: c.pos, type: c.type, family: typeFamily(c.cat, c.typ, c.typname),
        nullable: !c.notnull, default: c.gen ? null : c.def,
        generated: c.gen === "s" ? "stored" : c.gen === "v" ? "virtual" : null,
        identity: c.identity !== "", enumValues: c.enums, comment: c.comment,
      })),
      primaryKey,
      indexes: (idxsBy.get(r.oid) ?? []).map((i): IndexMeta => ({
        name: i.name, method: i.method, columns: i.cols ?? [], unique: i.unique, primary: i.primary, valid: i.valid,
        predicate: i.pred, definition: i.def, sizeBytes: i.size, scans: i.scans,
      })),
      constraints: constraints.map((c) => ({ name: c.name, type: CONSTRAINTS[c.type], columns: c.cols, definition: c.def })),
      junction:
        primaryKey.length >= 2 && fks.length === 2 &&
        fks.every((f) => f.cols.every((c) => primaryKey.includes(c))) &&
        primaryKey.every((c) => fks.some((f) => f.cols.includes(c))) && fks[0].target !== null,
    };
  });

  const byId = new Map(tables.map((t) => [t.id, t]));
  const relations = cons.flatMap((c): RelationMeta[] => {
    const source = idByOid.get(c.rel);
    const target = c.target === null ? undefined : idByOid.get(c.target);
    if (c.type !== "f" || !source || !target) return [];
    const table = byId.get(source)!;
    const sameSet = (cols: string[]) => cols.length === c.cols.length && cols.every((x) => c.cols.includes(x));
    // One-to-one only when uniqueness is guaranteed: a full (not partial) unique index on exactly these columns.
    const unique = table.indexes.some((i) => i.unique && i.valid && !i.predicate && sameSet(i.columns));
    return [{
      id: `${source}:${c.name}`,
      name: c.name,
      source, sourceColumns: c.cols, target, targetColumns: c.target_cols ?? [],
      cardinality: unique ? "one-to-one" : "one-to-many",
      optional: c.cols.some((name) => table.columns.find((x) => x.name === name)?.nullable),
      onUpdate: ACTIONS[c.upd] ?? "NO ACTION", onDelete: ACTIONS[c.del] ?? "NO ACTION",
      // Usable for the key when its leading columns are the key's columns, in any order.
      indexed: table.indexes.some((i) => i.valid && !i.predicate && sameSet(i.columns.slice(0, c.cols.length))),
    }];
  });

  return {
    engine: "postgres",
    version: info.version.split(" ")[0],
    database: info.db,
    user: info.usr,
    sizeBytes: siblings.find((s) => s.current)?.size ?? null,
    isReplica: info.replica,
    capturedAt: new Date().toISOString(),
    schemas: schemas.filter((s) => s.name !== "public" || rels.some((r) => r.schema === "public") || schemas.length === 1),
    tables,
    relations,
    dependencies: deps.flatMap((d) => {
      const source = idByOid.get(d.source), target = idByOid.get(d.target);
      return source && target ? [{ source, target }] : [];
    }),
    siblings: siblings.map((s) => ({ name: s.name, sizeBytes: s.size, current: s.current })),
  };
}
