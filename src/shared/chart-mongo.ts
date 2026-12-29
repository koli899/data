import { isTimeColumn, SCATTER_POINTS, SLICES, type ChartSpec } from "./chart";
import { isView, type TableMeta } from "./metadata";
import { shellCall, shellCollection } from "./mongo/print";

type Stage = Record<string, unknown>;

/**
 * Lists that have to be taken apart to reach these fields, or two fields that can't be combined because
 * each sits in a list of its own: every tag would be paired with every line of the order.
 */
export function listsFor(table: TableMeta, names: (string | null)[]): { lists: string[] } | { clash: [string, string] } {
  let longest: { name: string; lists: string[] } = { name: "", lists: [] };
  for (const name of names) {
    const lists = table.columns.find((c) => c.name === name)?.lists ?? [];
    const [short, long] = lists.length > longest.lists.length ? [longest.lists, lists] : [lists, longest.lists];
    if (!short.every((l, i) => l === long[i])) return { clash: [longest.name, name!] };
    if (lists.length > longest.lists.length) longest = { name: name!, lists };
  }
  return { lists: longest.lists };
}

/** One pipeline that only reads. The first stages turn a document into x, y and series, and the rest is the same for any collection. */
export function mongoChart(spec: ChartSpec, table: TableMeta): string {
  const meta = (name: string) => {
    const column = table.columns.find((c) => c.name === name);
    if (!column) throw new Error(`Unknown field ${name}`);
    return column;
  };
  const say = (stages: Stage[]) => `${shellCall(shellCollection(table.name), [["aggregate", stages]])};`;
  const x = meta(spec.x), time = isTimeColumn(x), slices = spec.type === "pie" || spec.type === "donut";
  const group = spec.group && !slices ? meta(spec.group).name : null;
  const y = spec.type === "scatter" || spec.agg !== "count" ? spec.y && meta(spec.y).name : null;
  const found = listsFor(table, spec.type === "histogram" ? [x.name] : [x.name, y, group]);
  // A document without the list still counts, as one without a value.
  const unwind = ("lists" in found ? found.lists : []).map((path) => ({ $unwind: { path: `$${path}`, preserveNullAndEmptyArrays: true } }));

  if (spec.type === "histogram") {
    const finite = { $match: { [x.name]: { $gt: -Infinity, $lt: Infinity } } }, value = { $toDouble: `$${x.name}` };
    const share = { $divide: [{ $subtract: [value, "$$low"] }, { $subtract: ["$$high", "$$low"] }] };
    return say([
      ...unwind, finite,
      { $group: { _id: null, low: { $min: value }, high: { $max: value } } },
      { $match: { $expr: { $gt: ["$high", "$low"] } } },
      { $lookup: {
        from: table.name, let: { low: "$low", high: "$high" },
        pipeline: [...unwind, finite, { $group: { _id: { $min: [spec.bins, { $add: [1, { $floor: { $multiply: [spec.bins, share] } }] }] }, value: { $sum: 1 } } }],
        as: "bins",
      } },
      { $unwind: "$bins" },
      { $project: { _id: 0, bin: "$bins._id", low: "$low", high: "$high", value: "$bins.value" } },
      { $sort: { bin: 1 } },
    ]);
  }
  if (spec.type === "scatter") {
    // Large collections are sampled at random; the first documents alone would mislead.
    const sample = (table.rowEstimate ?? 0) > SCATTER_POINTS * 5 && !isView(table.kind) ? [{ $sample: { size: SCATTER_POINTS * 2 } }] : [];
    return say([
      ...sample, ...unwind,
      { $match: { [x.name]: { $ne: null }, [y!]: { $ne: null } } },
      { $limit: SCATTER_POINTS },
      { $project: { _id: 0, x: `$${x.name}`, y: `$${y}`, ...(group ? { series: `$${group}` } : {}) } },
    ]);
  }

  const orNull = (path: string) => ({ $ifNull: [`$${path}`, null] });
  const label = time ? { $dateTrunc: { date: `$${x.name}`, unit: spec.bucket, ...(spec.bucket === "week" ? { startOfWeek: "monday" } : {}) } } : orNull(x.name);
  const stages: Stage[] = [
    ...unwind,
    ...(time ? [{ $match: { [x.name]: { $type: "date" } } }] : []),
    { $project: { _id: 0, x: label, ...(group ? { series: orNull(group) } : {}), ...(y ? { y: `$${y}` } : {}) } },
  ];
  const key = group ? { x: "$x", series: "$series" } : "$x";
  if (spec.agg === "distinct") stages.push({ $match: { y: { $ne: null } } }, { $group: { _id: { key, y: "$y" } } }, { $group: { _id: "$_id.key", value: { $sum: 1 } } });
  else if (spec.agg === "median") {
    const middle = (round: string) => ({ [round]: { $divide: [{ $add: ["$count", 1] }, 2] } });
    stages.push(
      { $match: { y: { $ne: null } } },
      { $setWindowFields: { partitionBy: key, sortBy: { y: 1 }, output: { place: { $documentNumber: {} }, count: { $count: {} } } } },
      { $match: { $expr: { $in: ["$place", [middle("$floor"), middle("$ceil")]] } } },
      { $group: { _id: key, value: { $avg: "$y" } } },
    );
  } else stages.push({ $group: { _id: key, value: spec.agg === "count" ? { $sum: 1 } : { [`$${spec.agg}`]: "$y" } } });

  const value = (path: string) => (spec.agg === "avg" || spec.agg === "median" ? { $round: [path, 4] } : path);
  if (time && !slices) return say([...stages, { $project: { _id: 0, x: group ? "$_id.x" : "$_id", ...(group ? { series: "$_id.series" } : {}), value: value("$value") } }, { $sort: { x: 1 } }]);
  if (group) {
    // Keep the biggest categories whole rather than the biggest category and group pairs.
    const total = { count: "$sum", sum: "$sum", distinct: "$sum", min: "$min", max: "$max", avg: "$avg", median: "$avg" }[spec.agg];
    return say([
      ...stages,
      { $group: { _id: "$_id.x", total: { [total]: "$value" }, parts: { $push: { series: "$_id.series", value: "$value" } } } },
      { $sort: { total: -1, _id: 1 } }, { $limit: spec.top },
      { $unwind: "$parts" },
      { $project: { _id: 0, x: "$_id", series: "$parts.series", value: value("$parts.value") } },
    ]);
  }
  return say([...stages, { $sort: { value: -1, _id: 1 } }, { $limit: slices ? SLICES : spec.top }, { $project: { _id: 0, x: "$_id", value: value("$value") } }]);
}
