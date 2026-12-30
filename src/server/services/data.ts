import "server-only";
import type { BrowseSpec, CountSpec, ExportSpec } from "@/shared/browse";
import { exportName, exportText } from "../adapters/export";
import { audit } from "../security/audit";
import { adapterFor, ownedConnection } from "./connections";
import { resolveTable } from "./metadata";

async function target(userId: string, connectionId: string, spec: { schema: string; table: string }) {
  const row = ownedConnection(userId, connectionId);
  const table = await resolveTable(userId, connectionId, spec.schema, spec.table);
  return { adapter: await adapterFor(row), table };
}

export async function browse(userId: string, connectionId: string, spec: BrowseSpec) {
  const { adapter, table } = await target(userId, connectionId, spec);
  return adapter.browse(table, spec);
}

export async function count(userId: string, connectionId: string, spec: CountSpec) {
  const { adapter, table } = await target(userId, connectionId, spec);
  return adapter.count(table, spec);
}

export async function getRow(userId: string, connectionId: string, spec: { schema: string; table: string; key: Record<string, string> }) {
  const { adapter, table } = await target(userId, connectionId, spec);
  return adapter.row(table, spec.key);
}

export async function getDefinition(userId: string, connectionId: string, schema: string, name: string) {
  const { adapter, table } = await target(userId, connectionId, { schema, table: name });
  return adapter.definition(table);
}

/** Streams straight from a database cursor, so table size doesn't affect memory. */
export async function exportTable(userId: string, connectionId: string, spec: ExportSpec, signal: AbortSignal, ip: string): Promise<Response> {
  const { adapter, table } = await target(userId, connectionId, spec);
  const abort = new AbortController();
  const source = exportText(adapter.stream(table, spec, AbortSignal.any([signal, abort.signal])), spec.format);
  // Pull the first batch before replying so a bad filter is a proper error, not a broken file.
  const first = await source.next();
  audit({ userId, action: "data.exported", target: `${connectionId}/${table.id}`, detail: spec.format, ip });

  const encoder = new TextEncoder();
  let pending = first;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (pending.done) return controller.close();
        controller.enqueue(encoder.encode(pending.value));
        pending = await source.next();
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      abort.abort();
      await source.return(undefined).catch(() => {});
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": spec.format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exportName(table, spec.format)}"`,
      "Cache-Control": "no-store",
    },
  });
}
