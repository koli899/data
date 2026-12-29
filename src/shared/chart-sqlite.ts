import { SCATTER_POINTS, SLICES, isTimeColumn, type Bucket, type ChartSpec } from "./chart";
import { isView, type ColumnMeta, type TableMeta } from "./metadata";
import { qualified, quoteIdent } from "./sql";

/** What SQLite's date functions need to read a column: text as it is, and a count of seconds or milliseconds with its unit. */
export const asMoment = (column: ColumnMeta, x: string) => (column.epoch === "ms" ? `${x} / 1000, 'unixepoch'` : column.epoch === "s" ? `${x}, 'unixepoch'` : x);

/** The first moment of each bucket. Weeks start on Monday: ahead to Sunday, then back six days. */
const BUCKET: Record<Bucket, (moment: string) => string> = {
  hour: (t) => `strftime('%Y-%m-%d %H:00:00', ${t})`,
  day: (t) => `date(${t})`,
  week: (t) => `date(${t}, 'weekday 0', '-6 days')`,
  month: (t) => `date(${t}, 'start of month')`,
  quarter: (t) => `date(${t}, 'start of month', '-' || ((strftime('%m', ${t}) - 1) % 3) || ' months')`,
  year: (t) => `date(${t}, 'start of year')`,
};

const labelOf = (column: ColumnMeta, x: string) =>
  column.family === "boolean" ? `CASE ${x} WHEN 1 THEN 'true' WHEN 0 THEN 'false' ELSE ${x} END`
  : column.family === "binary" ? `'0x' || lower(hex(${x}))`
  : x;

/** Any column can hold any value, and a stray "" in a column of numbers would sort above them all. */
const isNumber = (x: string) => `typeof(${x}) IN ('integer', 'real')`;

/** The SQLite version of `chartSql`: same column names and same meaning, different functions. */
export function sqliteChartSql(spec: ChartSpec, table: TableMeta): string {
  const meta = (name: string) => {
    const found = table.columns.find((c) => c.name === name);
    if (!found) throw new Error(`Unknown column ${name}`);
    return found;
  };
  const column = (name: string) => `t.${quoteIdent(meta(name).name, "sqlite")}`;
  const from = `${qualified(table.schema, table.name, "sqlite")} AS t`;
  const x = column(spec.x), xMeta = meta(spec.x);
  const time = isTimeColumn(xMeta);

  if (spec.type === "histogram") {
    return [
      `WITH span AS (`,
      `  SELECT min(${x}) * 1.0 AS low, max(${x}) * 1.0 AS high FROM ${from} WHERE ${isNumber(x)}`,
      `)`,
      `SELECT min(CAST((${x} - low) * ${spec.bins} / (high - low) AS INTEGER) + 1, ${spec.bins}) AS bin,`,
      `  low, high, count(*) AS value`,
      `FROM ${from} CROSS JOIN span`,
      `WHERE ${isNumber(x)} AND high > low`,
      `GROUP BY 1, 2, 3`,
      `ORDER BY 1`,
    ].join("\n");
  }
  if (spec.type === "scatter") {
    const y = column(spec.y!);
    // Large tables are sampled at random; the first rows alone would mislead.
    const rows = table.rowEstimate ?? 0;
    const share = Math.max(1, Math.round(((SCATTER_POINTS * 1.6) / rows) * 100_000));
    const sample = rows > SCATTER_POINTS * 5 && !isView(table.kind) ? ` AND abs(random() % 100000) < ${share}` : "";
    return [
      `SELECT ${time ? `datetime(${asMoment(xMeta, x)})` : x} AS x, ${y} AS y${spec.group ? `, ${labelOf(meta(spec.group), column(spec.group))} AS series` : ""}`,
      `FROM ${from}`,
      `WHERE ${time ? `${x} IS NOT NULL` : isNumber(x)} AND ${isNumber(y)}${sample}`,
      `LIMIT ${SCATTER_POINTS}`,
    ].join("\n");
  }

  const label = time ? BUCKET[spec.bucket](asMoment(xMeta, x)) : labelOf(xMeta, x);
  const slices = spec.type === "pie" || spec.type === "donut";
  const group = spec.group && !slices ? labelOf(meta(spec.group), column(spec.group)) : null;
  const y = spec.agg === "count" ? null : column(spec.y!);
  const value = { count: "count(*)", distinct: `count(DISTINCT ${y})`, sum: `sum(${y})`, avg: `round(avg(${y}), 4)`, median: `median(${y})`, min: `min(${y})`, max: `max(${y})` }[spec.agg];

  if (time && !slices) {
    return [`SELECT ${label} AS x${group ? `, ${group} AS series` : ""}, ${value} AS value`, `FROM ${from}`, `WHERE ${x} IS NOT NULL`, `GROUP BY ${group ? "1, 2" : "1"}`, `ORDER BY 1`].join("\n");
  }
  if (group) {
    // Keep the biggest categories whole rather than the biggest category and group pairs.
    return [
      `WITH top AS (`,
      `  SELECT ${label} AS x, ${value} AS total FROM ${from}`,
      `  GROUP BY 1 ORDER BY 2 DESC LIMIT ${spec.top}`,
      `)`,
      `SELECT ${label} AS x, ${group} AS series, ${value} AS value`,
      `FROM ${from} JOIN top ON top.x IS ${label}`,
      `GROUP BY 1, 2, top.total`,
      `ORDER BY top.total DESC, 1`,
    ].join("\n");
  }
  return [`SELECT ${label} AS x, ${value} AS value`, `FROM ${from}`, `GROUP BY 1`, `ORDER BY 2 DESC`, `LIMIT ${slices ? SLICES : spec.top}`].join("\n");
}
