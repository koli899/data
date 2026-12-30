import "server-only";
import type { ExportSpec } from "@/shared/browse";
import { csvCell, jsonRow } from "@/shared/serialize";
import type { ExportBatch } from "./types";

/** Batches of rows as the text of a file, one piece per batch. */
export async function* exportText(source: AsyncGenerator<ExportBatch>, format: ExportSpec["format"]): AsyncGenerator<string> {
  let index = 0;
  for await (const batch of source) {
    const lead = index === 0 ? (format === "csv" ? `${batch.columns.map((c) => csvCell(c.name)).join(",")}\r\n` : "[") : "";
    const body = batch.rows.map((row, i) =>
      format === "csv" ? `${row.map(csvCell).join(",")}\r\n` : `${index++ ? "," : ""}\n${batch.json?.[i] ?? jsonRow(batch.columns, row)}`);
    if (format === "csv") index += body.length;
    yield lead + body.join("");
  }
  if (format === "json") yield index ? "\n]\n" : "]\n";
}

export const exportName = (table: { schema: string; name: string }, format: ExportSpec["format"]) =>
  `${`${table.schema}.${table.name}`.replace(/[^\w.-]+/g, "_")}.${format}`;
