import type { CountResult, ExportSpec } from "@/shared/browse";
import type { ConnectionDto, ConnectionInput, ConnectionReport } from "@/shared/connection";
import { isLocalId, newLocalId } from "@/shared/local";
import type { DatabaseSnapshot } from "@/shared/metadata";
import type { HistoryEntry, QueryRequest, QueryResult, SavedQuery } from "@/shared/query";
import { redactSecrets } from "@/shared/sql";
import type { PastedStructure } from "@/shared/structure-paste";
import type { ApiInit } from "../api";
import { ApiError } from "../api-error";
import { copyKey, copyOf, endCopy } from "./copies";
import { read, remove, update, write } from "./disk";
import { helperFetch, helperJson } from "./helper";
import { ownEntry, useLocal, type LocalConnection } from "./store";

/**
 * Answers for databases that only this browser knows. It takes the same paths as the server's API
 * and gives the same answers, so no page has to know which kind of connection it's showing.
 */
const HISTORY_KEEP = 500;
const historyKey = () => `history:${useLocal.getState().owner}`;
const savedKey = () => `saved:${useLocal.getState().owner}`;
export const structureKey = (id: string) => `structure:${id}`;

const notFound = () => new ApiError("not_found", "This connection doesn't exist or was deleted.");
const noRows = () => new ApiError("connection", "Only the structure of this database is here, so there are no rows to read. Connect to it through the helper to run queries.");

/** The router's answer, or null when the request is for the server. */
export function localRequest(path: string, init: ApiInit): Promise<unknown> | null {
  const url = new URL(path, "http://local");
  const method = init.method ?? (init.body === undefined ? "GET" : "POST");
  const [, group, id = "", ...rest] = url.pathname.split("/");
  if (group === "local") return id === "connections" && rest[0] === "test" ? helperJson<ConnectionReport>("/test", { body: init.body, signal: init.signal }) : create(init.body as ConnectionInput);
  if (group === "connections" && isLocalId(id)) {
    const entry = ownEntry(id);
    return entry ? onConnection(entry, method, rest.join("/"), url, init) : Promise.reject(notFound());
  }
  const of = url.searchParams.get("connection") ?? "";
  if (group === "history" && isLocalId(of)) return method === "DELETE" ? clearHistory(of) : listHistory(url.searchParams);
  if (group === "saved-queries") {
    if (method === "POST" && isLocalId((init.body as { connectionId: string }).connectionId)) return saveQuery(init.body as Omit<SavedQuery, "id" | "updatedAt">);
    if (method === "DELETE" && isLocalId(id)) return dropSaved((q) => q.id === id);
    if (method === "GET" && isLocalId(of)) return read<SavedQuery[]>(savedKey()).then((all = []) => all.filter((q) => q.connectionId === of));
  }
  return null;
}

async function onConnection(entry: LocalConnection, method: string, action: string, url: URL, init: ApiInit): Promise<unknown> {
  if (method === "DELETE") return forget(entry);
  if (action === "query") return recorded(entry, init.body as QueryRequest, () => ask(entry, method, action, url, init) as Promise<QueryResult>);
  return ask(entry, method, action, url, init);
}

async function ask(entry: LocalConnection, method: string, action: string, url: URL, init: ApiInit): Promise<unknown> {
  if (entry.local === "structure") return askStructure(entry, action, url);
  if (entry.local === "copy") return askCopy(entry, method, action, url, init);
  const at = `/connections/${entry.id}`;
  if (method === "PATCH") {
    await helperJson(at, { method: "PUT", body: init.body });
    return useLocal.getState().put({ ...entry, ...settingsOf(init.body as ConnectionInput) });
  }
  if (action === "clone") {
    const { database } = init.body as { database: string };
    const twin = useLocal.getState().entries.find((e) => e.owner === entry.owner && e.local === "helper" && e.engine === entry.engine && e.host === entry.host && e.port === entry.port && e.username === entry.username && e.database === database);
    if (twin) return twin;
    // Without a name, MongoDB looks for the user in the database being opened. That isn't the new one.
    const authSource = entry.authSource || (entry.engine === "mongodb" && entry.username ? ((await helperJson<ConnectionReport>(`${at}/health`)).authSource ?? "") : "");
    const id = newLocalId();
    await helperJson(`${at}/clone`, { body: { id, database, authSource } });
    return useLocal.getState().put({ ...entry, id, database, authSource, name: database.slice(0, 60), allowWrites: false, createdAt: new Date().toISOString(), lastConnectedAt: null });
  }
  if (action !== "health") return helperJson(`${at}/${action}${url.search}`, { method, body: init.body, signal: init.signal });
  try {
    const report = await helperJson<ConnectionReport>(`${at}/health`, { method, signal: init.signal });
    if (report.state === "connected" && Date.now() - Date.parse(entry.lastConnectedAt ?? "1970") > 60_000) useLocal.getState().put({ ...(ownEntry(entry.id) ?? entry), lastConnectedAt: new Date().toISOString() });
    return report;
  } catch (error) {
    if (error instanceof ApiError && error.detail.state) return { state: error.detail.state, message: error.message, latencyMs: null, version: null, encrypted: null, canWrite: null } satisfies ConnectionReport;
    throw error;
  }
}

const here = (message: string): ConnectionReport => ({ state: "connected", message, latencyMs: null, version: null, encrypted: null, canWrite: null });

async function askStructure(entry: LocalConnection, action: string, url: URL): Promise<unknown> {
  if (action === "health") return here("The structure that was pasted.");
  if (action === "query/cancel") return { cancelled: false };
  if (action !== "snapshot" && action !== "definition") throw noRows();
  const stored = await read<PastedStructure>(structureKey(entry.id));
  if (!stored) throw new ApiError("not_found", "This browser no longer has this structure. Browsers can clear it when disk space is short. Delete the connection, then paste the structure again.");
  if (action === "snapshot") return stored.snapshot;
  const table = stored.snapshot.tables.find((t) => t.schema === url.searchParams.get("schema") && t.name === url.searchParams.get("table"));
  return { sql: (table && stored.definitions[table.id]) ?? null };
}

async function askCopy(entry: LocalConnection, method: string, action: string, url: URL, { body, signal }: ApiInit): Promise<unknown> {
  // Looking at a list of connections shouldn't start a database for each copy in it.
  if (action === "health") return here("A copy that runs inside this browser.");
  const copy = copyOf(entry.id);
  const call = (options: Parameters<typeof copy.run>[1]) => copy.run({ type: "call", method, action, input: method === "GET" ? Object.fromEntries(url.searchParams) : body }, { signal, ...options });
  if (action === "query/cancel") return copy.cancel((body as { runId: string }).runId);
  if (action === "query") {
    const { runId, timeoutMs = 30_000 } = body as QueryRequest;
    return call({ runId, limitMs: timeoutMs });
  }
  // A slow count is not a failure. The page then goes without one.
  if (action === "count") return call({ limitMs: 10_000 }).catch((error) => { if (error instanceof ApiError && error.code === "timeout") return { count: null, exact: false } satisfies CountResult; throw error; });
  const result = await call({});
  return action === "snapshot" ? ({ ...(result as DatabaseSnapshot), database: entry.database, user: "", siblings: [] } satisfies DatabaseSnapshot) : result;
}

/** Everything but the password, which only the helper gets to keep. */
const settingsOf = ({ name, engine, host, port, database, username, authSource, sslMode, sslCa, color, allowWrites }: ConnectionInput) => ({
  name, engine, host, port, database, username, authSource: authSource ?? "", sslMode, ...(sslCa === undefined ? {} : { hasCa: Boolean(sslCa.trim()) }), color, allowWrites,
});

async function create(input: ConnectionInput): Promise<ConnectionDto> {
  const id = newLocalId();
  await helperJson(`/connections/${id}`, { method: "PUT", body: input });
  return useLocal.getState().put({ id, hasCa: false, ...settingsOf(input), isSample: false, local: "helper", createdAt: new Date().toISOString(), lastConnectedAt: null });
}

const PLAIN = { engine: "postgres", host: "", port: 0, username: "", authSource: "", sslMode: "disable", hasCa: false, allowWrites: false, isSample: false, lastConnectedAt: null } as const;
/** A copy or a pasted structure, once what's in it has been stored. */
export async function keepHere(id: string, kind: "copy" | "structure", { name, database, color }: { name: string; database: string; color: number }, content: unknown): Promise<ConnectionDto> {
  await write(kind === "copy" ? copyKey(id) : structureKey(id), content);
  // Asks the browser not to clear it when space runs short. It may say no, and then nothing changes.
  void navigator.storage?.persist?.().catch(() => {});
  return useLocal.getState().put({ ...PLAIN, id, name: name.slice(0, 60), database, color, local: kind, createdAt: new Date().toISOString() });
}

async function forget(entry: LocalConnection) {
  if (entry.local === "helper") await helperJson(`/connections/${entry.id}`, { method: "DELETE" }).catch(() => {});
  endCopy(entry.id);
  await Promise.all([remove(copyKey(entry.id)), remove(structureKey(entry.id)), dropSaved((q) => q.connectionId === entry.id)]);
  useLocal.getState().drop(entry.id);
  return { ok: true };
}

async function saveQuery(input: Omit<SavedQuery, "id" | "updatedAt">): Promise<SavedQuery> {
  const saved = { ...input, id: newLocalId(), updatedAt: new Date().toISOString() };
  await update<SavedQuery[]>(savedKey(), (before = []) => [saved, ...before]);
  return saved;
}
const dropSaved = (gone: (q: SavedQuery) => boolean) => update<SavedQuery[]>(savedKey(), (before = []) => before.filter((q) => !gone(q))).then(() => ({ ok: true }));

async function recorded(entry: LocalConnection, spec: QueryRequest, run: () => Promise<QueryResult>): Promise<QueryResult> {
  const started = performance.now();
  const record = async (outcome: Pick<HistoryEntry, "status" | "error" | "rowCount">) => {
    if (spec.source === "chart") return;
    const line: HistoryEntry = {
      id: newLocalId(), connectionId: entry.id, connectionName: entry.name, sql: redactSecrets(spec.sql), mode: spec.mode ?? "read", source: "playground",
      durationMs: Math.round(performance.now() - started), createdAt: new Date().toISOString(), ...outcome,
    };
    // A full disk is no reason to hide the result.
    await update<HistoryEntry[]>(historyKey(), (before = []) => [line, ...before].slice(0, HISTORY_KEEP)).catch(() => {});
  };
  try {
    const result = await run();
    await record({ status: "ok", error: null, rowCount: result.affected ?? (spec.mode === "write" ? null : result.rows.length) });
    return result;
  } catch (error) {
    if (error instanceof ApiError) await record({ status: error.code === "cancelled" ? "cancelled" : "error", error: error.message, rowCount: null });
    throw error;
  }
}

async function listHistory(filter: URLSearchParams): Promise<HistoryEntry[]> {
  const of = filter.get("connection"), status = filter.get("status"), search = filter.get("search")?.toLowerCase();
  return ((await read<HistoryEntry[]>(historyKey())) ?? [])
    .filter((h) => (!of || h.connectionId === of) && (!status || h.status === status) && (!search || h.sql.toLowerCase().includes(search)))
    .slice(0, Number(filter.get("limit")) || 200);
}
async function clearHistory(of?: string): Promise<{ deleted: number }> {
  let deleted = 0;
  await update<HistoryEntry[]>(historyKey(), (before = []) => {
    const kept = of ? before.filter((h) => h.connectionId !== of) : [];
    deleted = before.length - kept.length;
    return kept;
  });
  return { deleted };
}

/** "All connections" means these too, so the server's answer is completed with what's kept here. */
export async function withLocalHistory(path: string, init: ApiInit, answer: unknown): Promise<unknown> {
  const { searchParams } = new URL(path, "http://local");
  if (searchParams.get("connection") || !useLocal.getState().owner) return answer;
  if (init.method === "DELETE") return { deleted: (answer as { deleted: number }).deleted + (await clearHistory()).deleted };
  const own = await listHistory(searchParams).catch(() => []);
  if (!own.length) return answer;
  return [...(answer as HistoryEntry[]), ...own].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, Number(searchParams.get("limit")) || 200);
}

/** The file for an export. The server streams one to disk by itself, but these have to pass through the page. */
export async function exportHere(id: string, spec: ExportSpec): Promise<Blob> {
  const entry = ownEntry(id);
  if (!entry) throw notFound();
  if (entry.local === "structure") throw noRows();
  if (entry.local === "helper") return (await helperFetch(`/connections/${id}/export`, { body: spec })).blob();
  const pieces: string[] = [];
  await copyOf(id).run({ type: "export", input: spec }, { onPiece: (piece) => pieces.push(piece), limitMs: 5 * 60_000 });
  return new Blob(pieces);
}
