import "server-only";
import type { DatabaseSnapshot } from "@/shared/metadata";
import { buildSnapshot, CATALOG_SQL, type Catalog } from "@/shared/postgres-catalog";
import type { PgSession } from "./executor";

export async function introspectPostgres(session: PgSession): Promise<DatabaseSnapshot> {
  const catalog: Record<string, unknown[]> = {};
  for (const [part, sql] of Object.entries(CATALOG_SQL)) {
    // Each query returns one JSON document, which avoids per-type parsing.
    const { rows } = await session.query(`SELECT coalesce(json_agg(q), '[]')::text FROM (${sql}) q`);
    catalog[part] = JSON.parse(rows[0][0] ?? "[]");
  }
  return buildSnapshot(catalog as Catalog);
}
