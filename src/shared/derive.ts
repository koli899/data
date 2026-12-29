import { isView, type DatabaseSnapshot, type RelationMeta, type TableMeta } from "./metadata";
import { dialectOf, SQLITE_SCHEMA, type Dialect } from "./sql";

/** Lookup structures built once per snapshot and reused by every view. */
export type SnapshotIndex = {
  tables: Map<string, TableMeta>;
  outgoing: Map<string, RelationMeta[]>;
  incoming: Map<string, RelationMeta[]>;
  /** Undirected neighbours through foreign keys and view dependencies. */
  neighbours: Map<string, Set<string>>;
  /** table id -> column -> relations that start there */
  foreignKeys: Map<string, Map<string, RelationMeta>>;
  schemaOrder: string[];
};

const cache = new WeakMap<DatabaseSnapshot, SnapshotIndex>();

export function indexSnapshot(snapshot: DatabaseSnapshot): SnapshotIndex {
  const hit = cache.get(snapshot);
  if (hit) return hit;
  const tables = new Map(snapshot.tables.map((t) => [t.id, t]));
  const outgoing = new Map<string, RelationMeta[]>();
  const incoming = new Map<string, RelationMeta[]>();
  const neighbours = new Map<string, Set<string>>(snapshot.tables.map((t) => [t.id, new Set()]));
  const foreignKeys: SnapshotIndex["foreignKeys"] = new Map();
  const add = <K, V>(map: Map<K, V[]>, key: K, value: V) => void (map.get(key)?.push(value) ?? map.set(key, [value]));

  for (const r of snapshot.relations) {
    add(outgoing, r.source, r);
    add(incoming, r.target, r);
    if (r.source !== r.target) {
      neighbours.get(r.source)?.add(r.target);
      neighbours.get(r.target)?.add(r.source);
    }
    const columns = foreignKeys.get(r.source) ?? new Map<string, RelationMeta>();
    // Prefer a single-column key when a column takes part in several.
    for (const c of r.sourceColumns) if (!columns.has(c) || r.sourceColumns.length === 1) columns.set(c, r);
    foreignKeys.set(r.source, columns);
  }
  for (const d of snapshot.dependencies) {
    neighbours.get(d.source)?.add(d.target);
    neighbours.get(d.target)?.add(d.source);
  }
  const index = { tables, outgoing, incoming, neighbours, foreignKeys, schemaOrder: orderSchemas(snapshot) };
  cache.set(snapshot, index);
  return index;
}

/** The six colours go to the schemas with the most tables, so none is spent on a near-empty one. */
function orderSchemas(snapshot: DatabaseSnapshot): string[] {
  const names = snapshot.schemas.map((s) => s.name);
  if (names.length <= 6) return names;
  const counts = new Map<string, number>();
  for (const t of snapshot.tables) counts.set(t.schema, (counts.get(t.schema) ?? 0) + 1);
  const chosen = new Set([...names].sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || names.indexOf(a) - names.indexOf(b)).slice(0, 6));
  return [...names.filter((n) => chosen.has(n)), ...names.filter((n) => !chosen.has(n))];
}

/** How many things point at a table and how many it points at, counting views that read it. */
export function linkCounts(snapshot: DatabaseSnapshot, id: string) {
  const { incoming, outgoing } = indexSnapshot(snapshot);
  return {
    in: (incoming.get(id)?.length ?? 0) + snapshot.dependencies.filter((d) => d.target === id).length,
    out: (outgoing.get(id)?.length ?? 0) + snapshot.dependencies.filter((d) => d.source === id).length,
  };
}

/** The schema a bare table name refers to. */
export const homeSchema = (snapshot: DatabaseSnapshot) => ({ postgres: "public", mysql: snapshot.database, sqlite: SQLITE_SCHEMA, mongo: snapshot.database })[dialectOf(snapshot.engine)];

const NO_KEY: Record<Dialect, string> = {
  postgres: "Rows can't be addressed individually, and logical replication can't update them.",
  mysql: "Rows can't be addressed individually, and InnoDB has to invent a hidden key for each one.",
  sqlite: "Rows only have a hidden number, which can change when the file is compacted.",
  mongo: "Documents can't be addressed individually.",
};

/** Stable colour per schema: it follows the schema, never its rank or filter. */
export function schemaColor(order: string[], schema: string): string {
  const i = order.indexOf(schema);
  return i >= 0 && i < 6 ? `var(--series-${i + 1})` : "var(--series-other)";
}

export type Finding = {
  id: string;
  severity: "warn" | "info";
  title: string;
  why: string;
  items: { tableId: string; label: string }[];
};

/** Checks that need only metadata, so they are free to run on every load. */
export function findIssues(snapshot: DatabaseSnapshot): Finding[] {
  const index = indexSnapshot(snapshot);
  const base = snapshot.tables.filter((t) => !isView(t.kind) && t.kind !== "foreign" && t.kind !== "virtual");
  const mongo = snapshot.engine === "mongodb";
  const findings: Finding[] = [
    {
      id: "no-pk", severity: "warn", title: "Tables without a primary key",
      why: NO_KEY[dialectOf(snapshot.engine)],
      items: base.filter((t) => !t.primaryKey.length && t.kind !== "timeseries").map((t) => ({ tableId: t.id, label: t.id })),
    },
    {
      id: "unindexed-fk", severity: "warn", title: mongo ? "References without an index" : "Foreign keys without an index",
      why: mongo ? "Finding the documents that belong to another one reads the whole collection." : "Deleting or updating a parent row scans the whole child table.",
      items: snapshot.relations.filter((r) => !r.indexed).map((r) => ({ tableId: r.source, label: `${r.source} (${r.sourceColumns.join(", ")})` })),
    },
    {
      id: "invalid-index", severity: "warn", title: "Invalid indexes",
      why: "A concurrent build failed. The index costs writes but is never used.",
      items: base.flatMap((t) => t.indexes.filter((i) => !i.valid).map((i) => ({ tableId: t.id, label: `${t.id}: ${i.name}` }))),
    },
    {
      id: "isolated", severity: "info", title: mongo ? "Collections with no relationships" : "Tables with no relationships",
      why: mongo ? "No field was found that holds the id of another collection, and no view reads them." : "No foreign key or view connects them to anything else.",
      items: base.filter((t) => !index.neighbours.get(t.id)?.size).map((t) => ({ tableId: t.id, label: t.id })),
    },
  ];
  return findings.filter((f) => f.items.length);
}
