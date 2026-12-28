import type { ConnectionState } from "./connection";

export type ErrorCode =
  | "unauthorized" | "forbidden" | "not_found" | "invalid" | "rate_limited" | "conflict"
  | "connection" | "query" | "timeout" | "cancelled" | "write_blocked" | "internal";

export type ApiErrorBody = {
  error: {
    code: ErrorCode;
    message: string;
    fields?: Record<string, string>;
    state?: ConnectionState;
    /** For SQL errors: where in the submitted text the engine stopped. */
    sql?: { position: number | null; line: number | null; column: number | null; detail: string | null; hint: string | null; sqlState: string | null };
  };
};
