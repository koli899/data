import "server-only";
import type { BrowseSpec, CountSpec, ExportSpec } from "@/shared/browse";
import { csvCell, jsonRow } from "@/shared/serialize";
import type { ExportBatch } from "../adapters/types";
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
  const source = adapter.stream(table, spec, AbortSignal.any([signal, abort.signal]));
  // Pull the first batch before replying so a bad filter is a proper error, not a broken file.
  const first = await source.next();
  audit({ userId, action: "data.exported", target: `${connectionId}/${table.id}`, detail: spec.format, ip });

  const encoder = new TextEncoder();
  let index = 0;
  const encode = (batch: ExportBatch) => {
    const lead = index === 0 ? (spec.format === "csv" ? `${batch.columns.map((c) => csvCell(c.name)).join(",")}\r\n` : "[") : "";
    const body = batch.rows.map((row, i) => {
      const line = spec.format === "csv" ? `${row.map(csvCell).join(",")}\r\n` : `${index ? "," : ""}\n${batch.json?.[i] ?? jsonRow(batch.columns, row)}`;
      index++;
      return line;
    });
    return encoder.encode(lead + body.join(""));
  };
  let pending = first;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (pending.done) {
          if (spec.format === "json") controller.enqueue(encoder.encode(index ? "\n]\n" : "]\n"));
          controller.close();
          return;
        }
        controller.enqueue(encode(pending.value));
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
  const filename = `${table.schema}.${table.name}`.replace(/[^\w.-]+/g, "_");
  return new Response(stream, {
    headers: {
      "Content-Type": spec.format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}.${spec.format}"`,
      "Cache-Control": "no-store",
    },
  });
}
