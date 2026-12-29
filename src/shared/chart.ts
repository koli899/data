import { z } from "zod";
import type { Cell, ResultColumn } from "./browse";
import { indexSnapshot } from "./derive";
import { isView, type ColumnMeta, type DatabaseSnapshot, type TableMeta } from "./metadata";
import { listsFor, mongoChart } from "./chart-mongo";
import { mysqlChartSql } from "./chart-mysql";
import { sqliteChartSql } from "./chart-sqlite";
import { qualified, quoteIdent, type Dialect } from "./sql";

export const CHART_TYPES = ["bar", "line", "area", "pie", "donut", "scatter", "histogram"] as const;
export type ChartType = (typeof CHART_TYPES)[number];
export const AGGREGATES = { count: "Count of rows", distinct: "Count of distinct", sum: "Sum", avg: "Average", median: "Median", min: "Minimum", max: "Maximum" } as const;
export type Aggregate = keyof typeof AGGREGATES;
export const BUCKETS = ["hour", "day", "week", "month", "quarter", "year"] as const;
export type Bucket = (typeof BUCKETS)[number];

export const chartSpec = z.object({
  type: z.enum(CHART_TYPES),
  table: z.string().min(1),
  x: z.string().min(1),
  agg: z.enum(Object.keys(AGGREGATES) as [Aggregate, ...Aggregate[]]).default("count"),
  y: z.string().nullable().default(null),
  group: z.string().nullable().default(null),
  bucket: z.enum(BUCKETS).default("month"),
  top: z.number().int().min(2).max(50).default(12),
  bins: z.number().int().min(5).max(60).default(24),
});
export type ChartSpec = z.output<typeof chartSpec>;

export const SCATTER_POINTS = 2_000;
export const SERIES_LIMIT = 6;
/** Slices are read in full, then the small ones are added up as "Other", so shares stay true. */
export const SLICES = 500;
const isTime = (c: ColumnMeta | undefined) => c?.family === "datetime" && !/^(time\b|interval)/i.test(c.type);
export const isTimeColumn = isTime;

/** What still has to be chosen, in words, or null when the chart can be drawn. */
export function missing(spec: ChartSpec, table: TableMeta): string | null {
  const x = table.columns.find((c) => c.name === spec.x);
  const y = table.columns.find((c) => c.name === spec.y);
  if (!x) return "Choose a column.";
  const lists = listsFor(table, [x.name, spec.agg !== "count" || spec.type === "scatter" ? spec.y : null, spec.group]);
  if ("clash" in lists && spec.type !== "histogram") return `${lists.clash[0]} and ${lists.clash[1]} are in two separate lists, so they can't be combined.`;
  if (spec.type === "histogram") return x.family === "number" ? null : "A histogram needs a number column.";
  if (spec.type === "scatter") return x.family !== "number" && !isTime(x) ? "The horizontal column must be a number or a date." : y?.family === "number" ? null : "Choose a number for the vertical axis.";
  if ((spec.type === "pie" || spec.type === "donut") && !["count", "sum"].includes(spec.agg)) return "Slices must add up to a whole, so use a count or a sum.";
  if (spec.agg === "count") return null;
  if (!y) return `Choose a column for the ${AGGREGATES[spec.agg].toLowerCase()}.`;
  if (["sum", "avg", "median"].includes(spec.agg) && y.family !== "number") return `${AGGREGATES[spec.agg]} needs a number column.`;
  if (["min", "max"].includes(spec.agg) && y.family !== "number") return "Choose a number column.";
  return null;
}

/** Builds one read-only statement. Every name is quoted and every number is validated. */
export function chartSql(spec: ChartSpec, table: TableMeta, dialect: Dialect = "postgres"): string {
  if (dialect === "mysql") return mysqlChartSql(spec, table);
  if (dialect === "sqlite") return sqliteChartSql(spec, table);
  if (dialect === "mongo") return mongoChart(spec, table);
  const column = (name: string) => {
    if (!table.columns.some((c) => c.name === name)) throw new Error(`Unknown column ${name}`);
    return `t.${quoteIdent(name)}`;
  };
  const from = `${qualified(table.schema, table.name)} AS t`;
  const x = column(spec.x);
  const xMeta = table.columns.find((c) => c.name === spec.x)!;

  if (spec.type === "histogram") {
    return [
      `WITH span AS (`,
      `  SELECT min(${x})::float8 AS low, max(${x})::float8 AS high FROM ${from}`,
      `)`,
      `SELECT least(width_bucket(${x}::float8, low, high, ${spec.bins}), ${spec.bins}) AS bin,`,
      `  low, high, count(*) AS value`,
      `FROM ${from}, span`,
      `WHERE ${x} IS NOT NULL AND high > low`,
      `GROUP BY 1, 2, 3`,
      `ORDER BY 1`,
    ].join("\n");
  }
  if (spec.type === "scatter") {
    const y = column(spec.y!);
    // Large tables are sampled across all pages; the first rows alone would mislead.
    const rows = table.rowEstimate ?? 0;
    const sample = rows > SCATTER_POINTS * 5 && !isView(table.kind) ? ` TABLESAMPLE SYSTEM (${Math.min(100, Math.max(0.01, Number(((SCATTER_POINTS * 160) / rows).toPrecision(3))))})` : "";
    return [
      `SELECT ${x} AS x, ${y} AS y${spec.group ? `, ${column(spec.group)}::text AS series` : ""}`,
      `FROM ${from}${sample}`,
      `WHERE ${x} IS NOT NULL AND ${y} IS NOT NULL`,
      `LIMIT ${SCATTER_POINTS}`,
    ].join("\n");
  }

  const y = spec.agg === "count" ? null : column(spec.y!);
  const value = {
    count: "count(*)", distinct: `count(DISTINCT ${y})`, sum: `sum(${y})`, avg: `round(avg(${y})::numeric, 4)`,
    median: `percentile_cont(0.5) WITHIN GROUP (ORDER BY ${y})`, min: `min(${y})`, max: `max(${y})`,
  }[spec.agg];
  const time = isTime(xMeta);
  const label = time ? `date_trunc('${spec.bucket}', ${x})::${spec.bucket === "hour" ? "timestamp" : "date"}` : `${x}::text`;
  const slices = spec.type === "pie" || spec.type === "donut";
  const group = spec.group && !slices ? column(spec.group) : null;

  if (time && !slices) {
    return [
      `SELECT ${label} AS x${group ? `, ${group}::text AS series` : ""}, ${value} AS value`,
      `FROM ${from}`,
      `WHERE ${x} IS NOT NULL`,
      `GROUP BY ${group ? "1, 2" : "1"}`,
      `ORDER BY 1`,
    ].join("\n");
  }
  if (group) {
    // Keep the biggest categories whole rather than the biggest category and group pairs.
    return [
      `WITH top AS (`,
      `  SELECT ${label} AS x, ${value} AS total FROM ${from}`,
      `  GROUP BY 1 ORDER BY 2 DESC NULLS LAST LIMIT ${spec.top}`,
      `)`,
      `SELECT ${label} AS x, ${group}::text AS series, ${value} AS value`,
      `FROM ${from} JOIN top ON top.x IS NOT DISTINCT FROM ${label}`,
      `GROUP BY 1, 2, top.total`,
      `ORDER BY top.total DESC NULLS LAST, 1`,
    ].join("\n");
  }
  return [`SELECT ${label} AS x, ${value} AS value`, `FROM ${from}`, `GROUP BY 1`, `ORDER BY 2 DESC NULLS LAST`, `LIMIT ${slices ? SLICES : spec.top}`].join("\n");
}

export type Series = { name: string; points: [string, number | null][] };
export type ChartData =
  | { kind: "category"; time: boolean; labels: string[]; series: { name: string; values: (number | null)[] }[]; folded: number }
  | { kind: "points"; time: boolean; series: { name: string; points: [number | string, number][] }[]; folded: number }
  | { kind: "bins"; bins: { low: number; high: number; value: number }[] };

const pad = (n: number) => String(n).padStart(2, "0");
/** Every bucket between the first and the last. Months without rows are shown, not skipped. */
export function everyBucket(first: string, last: string, bucket: Bucket): string[] {
  const at = (s: string) => new Date(`${s.replace(" ", "T")}${s.length > 10 ? "Z" : "T00:00:00Z"}`);
  const end = at(last).getTime();
  const out: string[] = [];
  for (const d = at(first); d.getTime() <= end && out.length <= 5000; ) {
    if (Number.isNaN(d.getTime())) return [];
    const day = `${String(d.getUTCFullYear()).padStart(4, "0")}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    out.push(bucket === "hour" ? `${day} ${pad(d.getUTCHours())}:00:00` : day);
    if (bucket === "hour") d.setUTCHours(d.getUTCHours() + 1);
    else if (bucket === "day" || bucket === "week") d.setUTCDate(d.getUTCDate() + (bucket === "day" ? 1 : 7));
    else d.setUTCMonth(d.getUTCMonth() + { month: 1, quarter: 3, year: 12 }[bucket]);
  }
  return out;
}

export const BLANK = "(no value)";
const num = (v: Cell | undefined) => (v === null || v === undefined ? null : Number(v));

/** Turns rows into series. Beyond six groups, the smallest are added up as "Other" when adding is meaningful. */
/** Adds up rows that would land on the same mark, so none hides another. The last cell is the value. */
export function addUp(rows: Cell[][]): Cell[][] {
  const seen = new Map<string, Cell[]>();
  for (const row of rows) {
    const key = JSON.stringify(row.slice(0, -1)), before = seen.get(key), value = row.at(-1) ?? null;
    if (!before) seen.set(key, row);
    else if (value !== null) seen.set(key, [...row.slice(0, -1), before.at(-1) == null ? value : String(Number(before.at(-1)) + Number(value))]);
  }
  return [...seen.values()];
}

/** MongoDB writes every date as a moment: 2026-01-01T00:00:00.000Z. Labels need the day, or the hour. */
const plainDate = (value: Cell, bucket?: Bucket): Cell => {
  const m = value === null ? null : /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d+)?Z$/.exec(value);
  return m ? (m[2] === "00:00:00" && bucket !== "hour" ? m[1] : `${m[1]} ${m[2]}`) : value;
};

export function shape(spec: Pick<ChartSpec, "type" | "agg" | "bins"> & { bucket?: Bucket }, columns: ResultColumn[], raw: Cell[][]): ChartData {
  let rows = raw;
  const at = (name: string) => columns.findIndex((c) => c.name === name);
  if (spec.type === "histogram") {
    const found = new Map(rows.map((r) => [Number(r[at("bin")]), Number(r[at("value")])]));
    const low = Number(rows[0]?.[at("low")] ?? 0), high = Number(rows[0]?.[at("high")] ?? 0);
    const width = (high - low) / spec.bins;
    // Empty ranges are part of the picture, so every bin is present.
    return { kind: "bins", bins: rows.length ? Array.from({ length: spec.bins }, (_, i) => ({ low: low + i * width, high: low + (i + 1) * width, value: found.get(i + 1) ?? 0 })) : [] };
  }
  const xAt = at("x"), sAt = at("series");
  const time = columns[xAt]?.family === "datetime";
  if (time && spec.type !== "scatter") rows = rows.map((r) => r.map((cell, i) => (i === xAt ? plainDate(cell, spec.bucket) : cell)));
  if (spec.type === "scatter") {
    const limit = 3; // More than three overlapping colours can't be told apart reliably.
    const all = new Map<string, [number | string, number][]>();
    for (const r of rows) {
      const name = sAt < 0 ? "" : (r[sAt] ?? BLANK);
      const list = all.get(name) ?? all.set(name, []).get(name)!;
      list.push([time ? r[xAt]! : Number(r[xAt]), Number(r[at("y")])]);
    }
    const ranked = [...all].sort((a, b) => b[1].length - a[1].length);
    const kept = ranked.slice(0, limit), rest = ranked.slice(limit);
    const series = kept.map(([name, points]) => ({ name, points }));
    if (rest.length) series.push({ name: "Other", points: rest.flatMap(([, p]) => p) });
    return { kind: "points", time, series, folded: rest.length };
  }
  const vAt = at("value");
  const additive = spec.agg === "count" || spec.agg === "sum";
  let labels = [...new Set(rows.map((r) => r[xAt] ?? BLANK))];
  const slices = spec.type === "pie" || spec.type === "donut";
  if (time && spec.bucket && labels.length > 1 && !slices) {
    const all = everyBucket(labels[0], labels.at(-1)!, spec.bucket);
    // Dates outside the plain calendar (BC, infinity) keep their own labels.
    if (all.length <= 5000 && (() => { const known = new Set(all); return labels.every((l) => known.has(l)); })()) labels = all;
  }
  if (slices) {
    const total = rows.map((r) => ({ name: r[xAt] ?? BLANK, value: num(r[vAt]) ?? 0 })).filter((r) => r.value > 0);
    const shown = total.length > SERIES_LIMIT + 1 ? total.slice(0, SERIES_LIMIT) : total;
    const rest = total.slice(shown.length);
    if (rest.length) shown.push({ name: "Other", value: rest.reduce((n, r) => n + r.value, 0) });
    return { kind: "category", time, labels: shown.map((r) => r.name), series: [{ name: "", values: shown.map((r) => r.value) }], folded: rest.length };
  }
  const index = new Map(labels.map((l, i) => [l, i]));
  const totals = new Map<string, number>();
  const table = new Map<string, (number | null)[]>();
  for (const r of rows) {
    const name = sAt < 0 ? "" : (r[sAt] ?? BLANK);
    const values = table.get(name) ?? table.set(name, labels.map(() => null)).get(name)!;
    const value = num(r[vAt]);
    values[index.get(r[xAt] ?? BLANK)!] = value;
    totals.set(name, (totals.get(name) ?? 0) + Math.abs(value ?? 0));
  }
  const ranked = [...table].sort((a, b) => totals.get(b[0])! - totals.get(a[0])!);
  const kept = ranked.slice(0, SERIES_LIMIT), rest = ranked.slice(SERIES_LIMIT);
  const series = kept.map(([name, values]) => ({ name, values }));
  if (additive && time && labels.length > rows.length / Math.max(1, table.size)) for (const [, values] of ranked) values.forEach((v, i) => { values[i] = v ?? 0; });
  if (rest.length && additive) series.push({ name: "Other", values: labels.map((_, i) => rest.reduce<number | null>((n, [, v]) => (v[i] === null ? n : (n ?? 0) + v[i]!), null)) });
  return { kind: "category", time, labels, series, folded: rest.length };
}

/** Reads any query result as a chart: first text or date column across, first number up. */
export function guessShape(columns: ResultColumn[]): { x: number; value: number; series: number } | null {
  const value = columns.findLastIndex((c) => c.family === "number");
  const x = columns.findIndex((c, i) => i !== value && c.family !== "json" && c.family !== "binary");
  if (value < 0 || x < 0) return null;
  const series = columns.findIndex((c, i) => i !== value && i !== x && ["text", "enum", "boolean"].includes(c.family));
  return { x, value, series };
}

const keyLike = (table: TableMeta, foreign: Set<string>, c: ColumnMeta) =>
  table.primaryKey.includes(c.name) || foreign.has(c.name) || /(^|_)id$/.test(c.name) || table.indexes.some((i) => i.unique && i.columns.length === 1 && i.columns[0] === c.name);
/** A document's own fields say more about it than the ones inside its objects, and those more than list items. */
const depth = (c: ColumnMeta) => (c.lists ? 2 : c.nested ? 1 : 0);

/** Starting points worth looking at, read from the schema alone. */
export function suggestCharts(snapshot: DatabaseSnapshot): { title: string; spec: ChartSpec }[] {
  const { foreignKeys } = indexSnapshot(snapshot);
  const base = (table: TableMeta, spec: Partial<ChartSpec> & Pick<ChartSpec, "type" | "x">) => chartSpec.parse({ table: table.id, ...spec });
  const out: { title: string; spec: ChartSpec }[] = [];
  const busiest = snapshot.tables.filter((t) => (t.rowEstimate ?? 0) > 20 && !isView(t.kind)).sort((a, b) => b.rowEstimate! - a.rowEstimate!);
  const words = (s: string) => s.replaceAll("_", " ");
  const seen = { time: 0, category: 0, spread: 0, scatter: 0 };
  for (const t of busiest) {
    const foreign = new Set(foreignKeys.get(t.id)?.keys());
    const columns = t.columns.toSorted((a, b) => depth(a) - depth(b));
    const time = columns.find(isTime);
    const category = columns.find((c) => c.family === "enum") ?? columns.find((c) => c.few && !c.lists) ?? columns.find((c) => c.family === "boolean");
    const numbers = columns.filter((c) => c.family === "number" && !keyLike(t, foreign, c));
    const money = numbers.find((c) => /total|amount|price|revenue|value|cost/i.test(c.name));
    if (time && money && seen.time < 2) { seen.time++; out.push({ title: `${words(money.name)} of ${words(t.name)} over time`, spec: base(t, { type: "area", x: time.name, agg: "sum", y: money.name }) }); }
    else if (time && seen.time < 2) { seen.time++; out.push({ title: `${words(t.name)} over time`, spec: base(t, { type: "line", x: time.name }) }); }
    if (category && seen.category < 2) { seen.category++; out.push({ title: `${words(t.name)} by ${words(category.name)}`, spec: base(t, { type: seen.category === 1 ? "bar" : "donut", x: category.name }) }); }
    if (money && seen.spread < 1) { seen.spread++; out.push({ title: `Spread of ${words(money.name)} in ${words(t.name)}`, spec: base(t, { type: "histogram", x: money.name }) }); }
    if (numbers.length > 1 && seen.scatter < 1) { seen.scatter++; out.push({ title: `${words(numbers[0].name)} against ${words(numbers[1].name)}`, spec: base(t, { type: "scatter", x: numbers[0].name, y: numbers[1].name }) }); }
    if (out.length >= 6) break;
  }
  return out.slice(0, 6).map((s) => ({ ...s, title: s.title.charAt(0).toUpperCase() + s.title.slice(1) }));
}
