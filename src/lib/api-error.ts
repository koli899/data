import type { ApiErrorBody, ErrorCode } from "@/shared/errors";

export class ApiError extends Error {
  constructor(readonly code: ErrorCode | "network", message: string, readonly detail: Partial<ApiErrorBody["error"]> = {}) {
    super(message);
  }
}

export const toApiError = (body: unknown) => {
  const e = (body as ApiErrorBody | null)?.error;
  return new ApiError(e?.code ?? "internal", e?.message ?? "The server returned an unexpected response.", e);
};
