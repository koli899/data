import "server-only";
import type { Cell, ResultColumn } from "@/shared/browse";
import type { TypeFamily } from "@/shared/metadata";

/** Column details as they arrive with a result. MariaDB adds a name for types that travel as text: uuid, inet6, or the format json. */
export type RawField = { name: string; columnType: number; flags: number; characterSet: number; columnLength: number; extendedTypeName?: string; extendedFormat?: string };

const UNSIGNED = 32, ENUM = 256, SET = 2048, BINARY_CHARSET = 63;
const NUMBERS: Record<number, string> = { 0: "decimal", 1: "tinyint", 2: "smallint", 3: "int", 4: "float", 5: "double", 8: "bigint", 9: "mediumint", 13: "year", 246: "decimal" };
const TIMES: Record<number, string> = { 7: "timestamp", 10: "date", 11: "time", 12: "datetime" };
const BIT = 16, VECTOR = 242, JSON_TYPE = 245, GEOMETRY = 255;

/** TINYINT(1) is what MySQL makes of BOOLEAN, and BIT(1) is used the same way. */
export const isFlag = (type: string) => /^(tinyint|bit)\(1\)/i.test(type);

/** The family of a declared type such as `int unsigned` or `enum('a','b')`. */
export function typeFamily(type: string): TypeFamily {
  const base = /^[a-z]+/i.exec(type)?.[0].toLowerCase() ?? "";
  if (isFlag(type)) return "boolean";
  if (/^(tinyint|smallint|mediumint|int|integer|bigint|decimal|numeric|float|double|real|year|bit)$/.test(base)) return "number";
  if (/^(date|datetime|timestamp|time)$/.test(base)) return "datetime";
  if (/^((var)?char|(tiny|medium|long)?text)$/.test(base)) return "text";
  if (/^((var)?binary|(tiny|medium|long)?blob)$/.test(base)) return "binary";
  if (base === "json") return "json";
  if (base === "uuid") return "uuid";
  if (base === "enum") return "enum";
  if (base === "set" || base === "vector") return "array";
  return "other";
}

/** The type of one result column. Results don't repeat the declared type, only what it was made of. */
export function describeField(f: RawField): ResultColumn {
  const { name, columnType: code } = f;
  const column = (type: string, family: TypeFamily = typeFamily(type)): ResultColumn => ({ name, type, family });
  if ((code === 1 || code === BIT) && f.columnLength === 1) return column(code === BIT ? "bit(1)" : "tinyint(1)");
  if (code in NUMBERS) return column(NUMBERS[code] + (f.flags & UNSIGNED && code !== 13 ? " unsigned" : ""));
  if (code in TIMES) return column(TIMES[code]);
  if (code === BIT) return column(`bit(${f.columnLength})`);
  if (code === JSON_TYPE) return column("json");
  if (code === GEOMETRY) return column("geometry");
  if (code === VECTOR) return column("vector");
  if (f.extendedFormat === "json") return column("json");
  if (f.extendedTypeName) return column(f.extendedTypeName);
  if (f.flags & ENUM) return column("enum");
  if (f.flags & SET) return column("set");
  if (code === 6) return column("null", "other");
  const binary = f.characterSet === BINARY_CHARSET, long = code >= 249 && code <= 252;
  return column(long ? (binary ? "blob" : "text") : binary ? "varbinary" : "varchar");
}

/** The database's own text for a value. Bytes that aren't text are shown as hex. */
export function toCell(f: RawField, value: Buffer | null, limit: number): Cell {
  if (value === null) return null;
  const { family, type } = describeField(f);
  if (f.columnType === BIT) {
    const n = value.length ? BigInt(`0x${value.toString("hex")}`) : BigInt(0);
    return family === "boolean" ? String(n === BigInt(1)) : n.toString();
  }
  if (type === "vector") return `[${Array.from({ length: Math.floor(value.length / 4) }, (_, i) => value.readFloatLE(i * 4)).join(",")}]`.slice(0, limit);
  if (family === "binary" || type === "geometry") return `0x${value.subarray(0, limit / 2).toString("hex")}`;
  const text = value.toString("utf8");
  if (family === "boolean") return text === "1" ? "true" : text === "0" ? "false" : text;
  return text.slice(0, limit);
}
