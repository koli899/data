import { z } from "zod";

export const FILTER_OPS = {
  eq: { label: "equals", needsValue: true },
  neq: { label: "does not equal", needsValue: true },
  contains: { label: "contains", needsValue: true },
  starts: { label: "starts with", needsValue: true },
  gt: { label: "greater than", needsValue: true },
  gte: { label: "at least", needsValue: true },
  lt: { label: "less than", needsValue: true },
  lte: { label: "at most", needsValue: true },
  in: { label: "is any of", needsValue: true },
  null: { label: "is NULL", needsValue: false },
  notnull: { label: "is not NULL", needsValue: false },
} as const;
export type FilterOp = keyof typeof FILTER_OPS;

/** The longest name a column or table can have. MongoDB's are paths, so they can be longer than those of SQL databases. */
const NAME = 255;

export const filterSchema = z.object({
  column: z.string().min(1).max(NAME),
  op: z.enum(Object.keys(FILTER_OPS) as [FilterOp, ...FilterOp[]]),
  value: z.string().max(2000).default(""),
});
export type Filter = z.infer<typeof filterSchema>;

export const sortSchema = z.object({ column: z.string().min(1).max(NAME), desc: z.boolean() });
export type Sort = z.infer<typeof sortSchema>;

export const PAGE_SIZES = [50, 100, 250, 500] as const;

const target = { schema: z.string().min(1).max(NAME), table: z.string().min(1).max(NAME) };
const conditions = { filters: z.array(filterSchema).max(20).default([]), search: z.string().max(200).default("") };

export const browseRequest = z.object({
  ...target,
  ...conditions,
  sort: z.array(sortSchema).max(4).default([]),
  page: z.number().int().min(0).max(10_000_000).default(0),
  pageSize: z.number().int().min(1).max(500).default(100),
  /** Primary key of the last row on the previous page. Enables constant-time paging. */
  after: z.array(z.string().max(2000)).max(16).optional(),
});
export type BrowseRequest = z.input<typeof browseRequest>;
export type BrowseSpec = z.output<typeof browseRequest>;

export const countRequest = z.object({ ...target, ...conditions, exact: z.boolean().default(false) });
export type CountSpec = z.output<typeof countRequest>;
export type CountResult = { count: number | null; exact: boolean };

export const rowRequest = z.object({ ...target, key: z.record(z.string(), z.string().max(2000)) });

export const exportRequest = z.object({
  ...target,
  ...conditions,
  sort: z.array(sortSchema).max(4).default([]),
  format: z.enum(["csv", "json"]),
  columns: z.array(z.string().max(NAME)).max(1600).optional(),
});
export type ExportSpec = z.output<typeof exportRequest>;

/**
 * Cells travel as the database's own text so int8, numeric and timestamps keep
 * full precision. JavaScript numbers would corrupt them.
 */
export type Cell = string | null;
export type ResultColumn = { name: string; type: string; family: import("./metadata").TypeFamily };

export type BrowseResult = {
  columns: ResultColumn[];
  rows: Cell[][];
  hasMore: boolean;
  durationMs: number;
  /** "row:column" positions whose text was cut for transport. */
  truncated: string[];
  sql: string;
};
