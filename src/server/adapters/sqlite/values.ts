import "server-only";
import type { Cell, ResultColumn } from "@/shared/browse";
import type { TypeFamily } from "@/shared/metadata";
import type { RawColumn } from "./executor";

/**
 * What a declared type is meant to hold. SQLite accepts any word as a type and stores any value in any column,
 * so this is a reading of the name, not a promise about the values.
 */
export function typeFamily(type: string): TypeFamily {
  const name = type.trim().toLowerCase();
  if (/^bool/.test(name)) return "boolean";
  if (/^(date|time)/.test(name)) return "datetime";
  if (/^jsonb?\b/.test(name)) return "json";
  if (/^(uuid|guid|uniqueidentifier)\b/.test(name)) return "uuid";
  if (/char|clob|text|string/.test(name)) return "text";
  if (/blob|binary|bytea|image/.test(name)) return "binary";
  if (/^(point|geom|(multi)?(line|polygon))/.test(name)) return "other";
  if (/int|real|floa|doub|dec|num|money|currency|serial|^year\b/.test(name)) return "number";
  return "other";
}

/** How SQLite compares a column: with these types it converts the other side to suit, so a value can always be sent as text. A column without a type is shown as "any". */
export const converts = (type: string) => !/^\s*(any)?\s*$/i.test(type) && !(/blob/i.test(type) && !/int|char|clob|text/i.test(type));

/** A date as SQLite's own functions read and write it. */
export const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:[ T]([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?\s*(?:Z|[+-]\d{2}:\d{2})?)?$/i;

const KIND: Record<RawColumn["kinds"][number], TypeFamily> = { integer: "number", real: "number", text: "text", blob: "binary" };

/** The type of a result column: the declared one when it comes straight from a table, and otherwise what the values show. */
export function describe(column: RawColumn, cells: Cell[]): ResultColumn {
  const { name, kinds } = column;
  const declared = column.type?.trim();
  const family = declared ? typeFamily(declared) : kinds.length && kinds.every((k) => KIND[k] === KIND[kinds[0]]) ? KIND[kinds[0]] : "other";
  const type = declared || (kinds.length ? kinds.join(" or ") : "null");
  // SQLite has no type for dates. Most are kept as text, and its date functions return text.
  const dated = family === "text" && kinds.length === 1 && kinds[0] === "text" && cells.every((c) => c === null || ISO_DATE.test(c));
  return { name, type, family: dated ? "datetime" : family };
}

/** Flags are kept as 1 and 0. */
export const flag = (value: Cell): Cell => (value === "1" ? "true" : value === "0" ? "false" : value);
