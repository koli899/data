const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const integer = new Intl.NumberFormat("en");

export const formatNumber = (n: number) => integer.format(n);
export const formatCompact = (n: number) => (Math.abs(n) < 10_000 ? integer.format(n) : compact.format(n));

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return "–";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB", "PB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function formatDuration(ms: number): string {
  if (ms < 1) return "<1 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

export function formatRelative(iso: string, now = Date.now()): string {
  const seconds = Math.round((now - new Date(iso).getTime()) / 1000);
  if (seconds < 45) return "just now";
  const steps: [number, string][] = [[60, "min"], [3600, "hr"], [86_400, "day"], [604_800, "wk"], [2_629_800, "mo"], [31_557_600, "yr"]];
  let label = "";
  for (const [size, unit] of steps) {
    const n = Math.round(seconds / size);
    if (n < 1) break;
    label = `${n} ${unit}${n > 1 && unit !== "min" && unit !== "mo" ? "s" : ""} ago`;
  }
  return label || "1 min ago";
}

export const plural = (n: number, one: string, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;

/** MySQL spells out every value in the type of an enum, which can run to hundreds of characters. */
export const typeName = (type: string) => type.replace(/^(enum|set)\([\s\S]*\)/i, "$1");

/** Compact spelling of a type for tight spaces. */
export const shortType = (type: string) =>
  typeName(type).replace("timestamp with time zone", "timestamptz").replace("timestamp without time zone", "timestamp").replace("time without time zone", "time")
    .replace("character varying", "varchar").replace(/^character\b/, "char").replace("double precision", "float8").replace(/^"?[\w ]+"?\.(?=[\w"])/, "");
