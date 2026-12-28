import type { Cell, ResultColumn } from "./browse";

export const csvCell = (value: Cell) =>
  value === null ? "" : value === "" || /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

/** One JSON object. Numbers stay numbers only when JSON readers can hold them exactly. */
export function jsonRow(columns: ResultColumn[], row: Cell[]): string {
  const parts = columns.map((column, i) => {
    const value = row[i];
    let encoded = JSON.stringify(value);
    if (value !== null) {
      if (column.family === "boolean" && (value === "true" || value === "false")) encoded = value;
      else if (column.family === "json" && isJson(value)) encoded = value;
      else if (column.family === "number" && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(value) && value.replace(/\D/g, "").length <= 15) encoded = value;
    }
    return `${JSON.stringify(column.name)}:${encoded}`;
  });
  return `{${parts.join(",")}}`;
}

/** Cells can be cut for transport; half a document must stay a string. */
function isJson(text: string) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

export const toCsv = (columns: ResultColumn[], rows: Cell[][]) =>
  [columns.map((c) => csvCell(c.name)), ...rows.map((r) => r.map(csvCell))].map((r) => r.join(",")).join("\r\n") + "\r\n";
export const toJson = (columns: ResultColumn[], rows: Cell[][]) =>
  rows.length ? `[\n${rows.map((r) => `  ${jsonRow(columns, r)}`).join(",\n")}\n]\n` : "[]\n";
export const toTsv = (rows: Cell[][]) => rows.map((r) => r.map((c) => (c ?? "").replace(/[\t\r\n]+/g, " ")).join("\t")).join("\n");
