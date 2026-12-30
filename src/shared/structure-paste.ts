import { z } from "zod";
import { tableId, type DatabaseSnapshot } from "./metadata";
import { buildSnapshot, CATALOG_SQL, USER_SCHEMA, type Catalog } from "./postgres-catalog";

/**
 * A database's structure without a connection: someone runs one query themselves and pastes what
 * it prints. The query only reads catalogs, so there are no rows in it and no password.
 */
export type PastedStructure = { snapshot: DatabaseSnapshot; /** table id -> the query behind a view */ definitions: Record<string, string> };

const PARTS: Record<string, string> = {
  ...CATALOG_SQL,
  // Names of other databases on the server have nothing to do with this one's structure.
  siblings: `SELECT * FROM (${CATALOG_SQL.siblings}) s WHERE s.current`,
  views: `SELECT c.oid::int8 AS rel, pg_get_viewdef(c.oid, true) AS def FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('v','m') AND ${USER_SCHEMA}`,
};

/** jsonb rather than json: its text has no line breaks, which psql would decorate and terminals would split. */
export const STRUCTURE_SQL = `SELECT jsonb_build_object('usequery', 1,\n${Object.entries(PARTS)
  .map(([part, sql]) => `'${part}', (SELECT coalesce(jsonb_agg(q), '[]') FROM (${sql.replace(/\s+/g, " ").trim()}) q)`)
  .join(",\n")})::text AS structure;`;

const text = z.string(), flag = z.boolean(), whole = z.number();
const list = z.array(text);
const pasted = z.object({
  usequery: z.literal(1),
  info: z.array(z.object({ db: text, usr: text, version: text, replica: flag })).length(1),
  siblings: z.array(z.object({ name: text, size: whole.nullable(), current: flag })),
  schemas: z.array(z.object({ name: text, comment: text.nullable() })),
  rels: z.array(z.object({
    oid: whole, schema: text, name: text, kind: z.enum(["r", "p", "v", "m", "f"]), comment: text.nullable(), estimate: whole, live: whole.nullable(),
    size: whole.nullable(), index_size: whole.nullable(), partitions: whole,
  })),
  cols: z.array(z.object({
    rel: whole, name: text, pos: whole, type: text, cat: text, typ: text, typname: text, notnull: flag, def: text.nullable(), gen: text, identity: text,
    enums: list.nullable(), comment: text.nullable(),
  })),
  cons: z.array(z.object({
    rel: whole, name: text, type: z.enum(["p", "u", "f", "c", "x"]), cols: list, def: text, target: whole.nullable(), target_cols: list.nullable(), upd: text, del: text,
  })),
  idxs: z.array(z.object({
    rel: whole, name: text, method: text, cols: list.nullable(), unique: flag, primary: flag, valid: flag, pred: text.nullable(), def: text, size: whole.nullable(), scans: whole.nullable(),
  })),
  deps: z.array(z.object({ source: whole, target: whole })),
  views: z.array(z.object({ rel: whole, def: text.nullable() })),
});

/** The JSON inside whatever was copied: psql adds a heading and a row count, and others quote the cell as in a CSV file. */
function findJson(input: string): unknown {
  const from = input.indexOf("{"), to = input.lastIndexOf("}");
  if (from < 0 || to < from) return undefined;
  const found = input.slice(from, to + 1);
  // Some terminals copy a long line as several. There are no line breaks of its own to lose.
  const joined = found.replace(/\r?\n/g, "");
  for (const candidate of [found, joined, joined.replaceAll('""', '"')]) {
    try {
      return JSON.parse(candidate);
    } catch { /* not this one */ }
  }
  return undefined;
}

export function readStructure(input: string): PastedStructure {
  if (/^\s*select\s+jsonb_build_object/i.test(input)) throw new Error("This is the query itself. Run it in your database, then paste what it returns.");
  const json = findJson(input);
  if (json === undefined) {
    throw new Error(input.includes("{") ? "The result is cut off or changed. Copy all of it, or save it to a file and choose that." : "This doesn't look like the query's result. It starts with a { and ends with a }.");
  }
  const parsed = pasted.safeParse(json);
  if (!parsed.success) throw new Error("This isn't the result of the query above. Copy the query again, run it, and paste everything it returns.");
  const { views, usequery: _, ...catalog } = parsed.data;
  const snapshot = buildSnapshot({ ...catalog, idxs: catalog.idxs.map((i) => ({ ...i, cols: i.cols ?? [] })) } satisfies Catalog);
  const ids = new Map(catalog.rels.map((r) => [r.oid, tableId(r.schema, r.name)]));
  return { snapshot, definitions: Object.fromEntries(views.flatMap((v) => (v.def && ids.has(v.rel) ? [[ids.get(v.rel)!, v.def]] : []))) };
}
