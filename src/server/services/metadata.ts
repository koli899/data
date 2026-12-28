import "server-only";
import type { DatabaseSnapshot, TableMeta } from "@/shared/metadata";
import { tableId } from "@/shared/metadata";
import { AppError } from "../http/errors";
import { adapterFor, ownedConnection } from "./connections";

type Entry = { snapshot: Promise<DatabaseSnapshot>; at: number };
const store: Map<string, Entry> = ((globalThis as { __quarrySnapshots?: Map<string, Entry> }).__quarrySnapshots ??= new Map());
const TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 100;

export async function getSnapshot(userId: string, connectionId: string, refresh = false): Promise<DatabaseSnapshot> {
  const row = ownedConnection(userId, connectionId);
  const hit = store.get(connectionId);
  if (hit && !refresh && Date.now() - hit.at < TTL_MS) return hit.snapshot;
  const snapshot = adapterFor(row).then((a) => a.introspect());
  const entry = { snapshot, at: Date.now() };
  store.set(connectionId, entry);
  if (store.size > MAX_ENTRIES) store.delete(store.keys().next().value!);
  // Don't cache failures.
  snapshot.catch(() => store.get(connectionId) === entry && store.delete(connectionId));
  return snapshot;
}

export const forgetSnapshot = (connectionId: string) => store.delete(connectionId);

/** Requests name a table; only tables found by introspection are ever queried. */
export async function resolveTable(userId: string, connectionId: string, schema: string, name: string): Promise<TableMeta> {
  const id = tableId(schema, name);
  const find = (s: DatabaseSnapshot) => s.tables.find((t) => t.id === id);
  const table = find(await getSnapshot(userId, connectionId)) ?? find(await getSnapshot(userId, connectionId, true));
  if (!table) throw new AppError("not_found", `${id} doesn't exist in this database.`);
  return table;
}
