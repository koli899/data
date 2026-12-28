import { SCATTER_POINTS, SLICES, isTimeColumn, type Bucket, type ChartSpec } from "./chart";
import { isView, type ColumnMeta, type TableMeta } from "./metadata";
import { qualified, quoteIdent } from "./sql";

/** The first moment of each bucket, as a real date so the axis can treat it as time. Weeks start on Monday. */
const BUCKET: Record<Bucket, (x: string) => string> = {
  hour: (x) => `CAST(DATE_FORMAT(${x}, '%Y-%m-%d %H:00:00') AS DATETIME)`,
  day: (x) => `DATE(${x})`,
  week: (x) => `DATE(${x}) - INTERVAL WEEKDAY(${x}) DAY`,
  month: (x) => `CAST(DATE_FORMAT(${x}, '%Y-%m-01') AS DATE)`,
  quarter: (x) => `MAKEDATE(YEAR(${x}), 1) + INTERVAL QUARTER(${x}) - 1 QUARTER`,
  year: (x) => `MAKEDATE(YEAR(${x}), 1)`,
};

/** A readable category. Other types already print well, and keep their own rules for equality. */
const labelOf = (column: ColumnMeta, x: string) =>
  column.family === "boolean" ? `CASE ${x} WHEN 1 THEN 'true' WHEN 0 THEN 'false' ELSE CAST(${x} AS CHAR) END`
  : column.family === "binary" ? `LOWER(CONCAT('0x', HEX(${x})))`
  : x;

/** The MySQL version of `chartSql`: same column names and same meaning, different functions. */
export function mysqlChartSql(spec: ChartSpec, table: TableMeta): string {
  const meta = (name: string) => {
    const found = table.columns.find((c) => c.name === name);
    if (!found) throw new Error(`Unknown column ${name}`);
    return found;
  };
  const column = (name: string) => `t.${quoteIdent(meta(name).name, "mysql")}`;
  const from = `${qualified(table.schema, table.name, "mysql")} AS t`;
  const x = column(spec.x), xMeta = meta(spec.x);

  if (spec.type === "histogram") {
    return [
      `WITH span AS (`,
      `  SELECT MIN(${x}) + 0E0 AS low, MAX(${x}) + 0E0 AS high FROM ${from}`,
      `)`,
      `SELECT LEAST(FLOOR((${x} - low) * ${spec.bins} / (high - low)) + 1, ${spec.bins}) AS bin,`,
      `  low, high, COUNT(*) AS value`,
      `FROM ${from} CROSS JOIN span`,
      `WHERE ${x} IS NOT NULL AND high > low`,
      `GROUP BY 1, 2, 3`,
      `ORDER BY 1`,
    ].join("\n");
  }
  if (spec.type === "scatter") {
    const y = column(spec.y!);
    // Large tables are sampled at random; the first rows alone would mislead.
    const rows = table.rowEstimate ?? 0;
    const share = Number(((SCATTER_POINTS * 1.6) / rows).toPrecision(3));
    const sample = rows > SCATTER_POINTS * 5 && !isView(table.kind) ? ` AND RAND() < ${share}` : "";
    return [
      `SELECT ${x} AS x, ${y} AS y${spec.group ? `, ${labelOf(meta(spec.group), column(spec.group))} AS series` : ""}`,
      `FROM ${from}`,
      `WHERE ${x} IS NOT NULL AND ${y} IS NOT NULL${sample}`,
      `LIMIT ${SCATTER_POINTS}`,
    ].join("\n");
  }

  const time = isTimeColumn(xMeta);
  const label = time ? BUCKET[spec.bucket](x) : labelOf(xMeta, x);
  const slices = spec.type === "pie" || spec.type === "donut";
  const group = spec.group && !slices ? labelOf(meta(spec.group), column(spec.group)) : null;
  const y = spec.agg === "count" ? null : column(spec.y!);
  const where = time && !slices ? `\nWHERE ${x} IS NOT NULL` : "";

  if (spec.agg === "median") {
    // MySQL has no median, so take the middle row of each group, or the average of the middle two.
    const ranked = (series: string | null) => [
      `ranked AS (`,
      `  SELECT ${label} AS x${series ? `, ${series} AS series` : ""}, ${y} AS v,`,
      `    ROW_NUMBER() OVER (PARTITION BY ${[label, series].filter(Boolean).join(", ")} ORDER BY ${y} IS NULL, ${y}) AS place,`,
      `    COUNT(${y}) OVER (PARTITION BY ${[label, series].filter(Boolean).join(", ")}) AS total`,
      `  FROM ${from}${where.replace("\n", "\n  ")}`,
      `)`,
    ].join("\n");
    const middle = "place IN (FLOOR((total + 1) / 2), CEIL((total + 1) / 2))";
    if (time || !group) {
      return [
        `WITH ${ranked(group)}`,
        `SELECT x${group ? ", series" : ""}, AVG(v) AS value`,
        `FROM ranked`,
        `WHERE ${middle}`,
        `GROUP BY ${group ? "1, 2" : "1"}`,
        time ? `ORDER BY 1` : `ORDER BY 2 DESC\nLIMIT ${spec.top}`,
      ].join("\n");
    }
    return [
      `WITH ${ranked(null).replace("ranked AS", "whole AS")},`,
      `top AS (`,
      `  SELECT x, AVG(v) AS total FROM whole WHERE ${middle}`,
      `  GROUP BY 1 ORDER BY 2 DESC LIMIT ${spec.top}`,
      `),`,
      ranked(group),
      `SELECT ranked.x, ranked.series, AVG(ranked.v) AS value`,
      `FROM ranked JOIN top ON top.x <=> ranked.x`,
      `WHERE ranked.${middle.replaceAll("total", "ranked.total")}`,
      `GROUP BY 1, 2, top.total`,
      `ORDER BY top.total DESC, 1`,
    ].join("\n");
  }

  const value = { count: "COUNT(*)", distinct: `COUNT(DISTINCT ${y})`, sum: `SUM(${y})`, avg: `ROUND(AVG(${y}), 4)`, min: `MIN(${y})`, max: `MAX(${y})` }[spec.agg];
  if (time && !slices) {
    return [`SELECT ${label} AS x${group ? `, ${group} AS series` : ""}, ${value} AS value`, `FROM ${from}${where}`, `GROUP BY ${group ? "1, 2" : "1"}`, `ORDER BY 1`].join("\n");
  }
  if (group) {
    // Keep the biggest categories whole rather than the biggest category and group pairs.
    return [
      `WITH top AS (`,
      `  SELECT ${label} AS x, ${value} AS total FROM ${from}`,
      `  GROUP BY 1 ORDER BY 2 DESC LIMIT ${spec.top}`,
      `)`,
      `SELECT ${label} AS x, ${group} AS series, ${value} AS value`,
      `FROM ${from} JOIN top ON top.x <=> ${label}`,
      `GROUP BY 1, 2, top.total`,
      `ORDER BY top.total DESC, 1`,
    ].join("\n");
  }
  return [`SELECT ${label} AS x, ${value} AS value`, `FROM ${from}`, `GROUP BY 1`, `ORDER BY 2 DESC`, `LIMIT ${slices ? SLICES : spec.top}`].join("\n");
}
