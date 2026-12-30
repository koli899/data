import { ApiError, toApiError } from "./api-error";
import { localRequest, withLocalHistory } from "./local/router";

export { ApiError };

export type ApiInit = { method?: string; body?: unknown; signal?: AbortSignal };

export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  // Some databases are only known to this browser. What's asked of them must not reach the server.
  const local = localRequest(path, init);
  if (local) return local as Promise<T>;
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
    // A full load on purpose: it drops every cached row that belonged to the expired session.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (response.status === 401 && !path.startsWith("/auth")) location.assign("/sign-in");
    throw toApiError(body);
  }
  return (path.startsWith("/history") ? await withLocalHistory(path, init, body) : body) as T;
}

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");
