import { z } from "zod";
import type { Cell, ResultColumn } from "./browse";

export const ROW_LIMITS = [100, 500, 1000, 5000] as const;

export const queryRequest = z.object({
  /** Client-generated so the query can be cancelled while it runs. */
  runId: z.string().uuid(),
  sql: z.string().min(1, "Write a query first").max(200_000),
  limit: z.number().int().min(1).max(5000).default(500),
  timeoutMs: z.number().int().min(1000).max(120_000).default(30_000),
  mode: z.enum(["read", "write"]).default("read"),
  /** Must be true for write mode. The UI sets it only after a confirmation. */
  confirmed: z.boolean().default(false),
  source: z.enum(["playground", "chart"]).default("playground"),
});
export type QueryRequest = z.input<typeof queryRequest>;
export type QuerySpec = z.output<typeof queryRequest>;

export type QueryResult = {
  columns: ResultColumn[];
  rows: Cell[][];
  /** More rows exist beyond the limit. */
  limited: boolean;
  command: string;
  affected: number | null;
  durationMs: number;
};

export type HistoryEntry = {
  id: string;
  connectionId: string | null;
  connectionName: string;
  sql: string;
  mode: "read" | "write";
  source: "playground" | "chart";
  status: "ok" | "error" | "cancelled";
  error: string | null;
  rowCount: number | null;
  durationMs: number;
  createdAt: string;
};

export const savedQueryInput = z.object({
  connectionId: z.string().min(1),
  name: z.string().trim().min(1, "Name this query").max(80),
  sql: z.string().min(1).max(200_000),
});
export type SavedQuery = { id: string; connectionId: string; name: string; sql: string; updatedAt: string };

/** A plan written as text in one column. MySQL and MariaDB answer a plain EXPLAIN with a table instead, which is shown as one. */
export const isTextPlan = ({ columns, command }: Pick<QueryResult, "columns" | "command">) =>
  columns.length === 1 && (columns[0].name === "QUERY PLAN" || /^(explain|analyze)$/i.test(command));
