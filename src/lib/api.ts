import type { ApiErrorBody, ErrorCode } from "@/shared/errors";

export class ApiError extends Error {
  constructor(readonly code: ErrorCode | "network", message: string, readonly detail: Partial<ApiErrorBody["error"]> = {}) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new ApiError("network", "Can't reach the Quarry server. Check your connection and try again.");
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const e = (body as ApiErrorBody | null)?.error;
    // A full load on purpose: it drops every cached row that belonged to the expired session.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (response.status === 401 && !path.startsWith("/auth")) location.assign("/sign-in");
    throw new ApiError(e?.code ?? "internal", e?.message ?? "The server returned an unexpected response.", e);
  }
  return body as T;
}

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");
