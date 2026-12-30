import type { ConnectionState } from "@/shared/connection";
import { CODE_HEADER, HELPER_ORIGINS, HELPER_PROTOCOL, type HelperHello } from "@/shared/local";
import { ApiError, toApiError } from "../api-error";
import type { ApiInit } from "../api";
import { useLocal } from "./store";

export type HelperStatus =
  | { state: "ready"; hello: HelperHello }
  /** The browser will ask for permission, so it takes a click to go on. */
  | { state: "ask" }
  | { state: "missing" }
  | { state: "blocked" }
  /** One is running, but not for this page or with another code. */
  | { state: "other" }
  | { state: "outdated" };

/** Where the helper answered last. */
let base: string | null = null;

const onThisComputer = () => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

/** Chrome and its relatives ask before a website may reach a program on the same computer. The name of that permission changed once. */
async function permission(): Promise<PermissionState | "unknown"> {
  if (onThisComputer()) return "granted";
  for (const name of ["loopback-network", "local-network-access"]) {
    try {
      return (await navigator.permissions.query({ name: name as PermissionName })).state;
    } catch { /* this browser doesn't know it */ }
  }
  return "unknown";
}

const failure = (state: ConnectionState, message: string) => new ApiError("connection", message, { state });
const MISSING = "The helper isn't running on this computer. Start it, then try again.";
const BLOCKED = "This browser doesn't let this page reach programs on this computer. Allow it in the site settings, next to the address.";

const ask = (origin: string, path: string, { method, body, signal }: ApiInit) => {
  const { codes, owner } = useLocal.getState();
  return fetch(`${origin}${path}`, {
    method: method ?? (body === undefined ? "GET" : "POST"), signal, cache: "no-store", credentials: "omit",
    headers: { [CODE_HEADER]: codes[owner ?? ""] ?? "", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
};

async function locate(): Promise<{ origin: string; response: Response } | null> {
  // More than one can be running, for another account or another copy of the app.
  let refused: { origin: string; response: Response } | null = null;
  for (const origin of [...HELPER_ORIGINS].sort((a, b) => Number(b === base) - Number(a === base))) {
    try {
      const response = await ask(origin, "/hello", {});
      if (!response.ok) { refused ??= { origin, response }; continue; }
      base = origin;
      return { origin, response };
    } catch { /* nothing there, or it doesn't talk to this page */ }
  }
  return refused;
}

export async function helperStatus(asked: boolean): Promise<HelperStatus> {
  const allowed = await permission();
  if (allowed === "denied") return { state: "blocked" };
  if (allowed === "prompt" && !asked) return { state: "ask" };
  const found = await locate();
  if (!found) {
    if ((await permission()) === "denied") return { state: "blocked" };
    // This can't read an answer, but it does tell whether something is there.
    const there = await Promise.all(HELPER_ORIGINS.map((origin) => fetch(origin, { mode: "no-cors", cache: "no-store" }).then(() => true, () => false)));
    return { state: there.some(Boolean) ? "other" : "missing" };
  }
  if (!found.response.ok) return { state: "other" };
  const hello = (await found.response.json()) as HelperHello;
  return hello.protocol === HELPER_PROTOCOL ? { state: "ready", hello } : { state: "outdated" };
}

/** Sends one request to the helper. Rows and passwords go straight there, never through the app's server. */
export async function helperFetch(path: string, init: ApiInit = {}): Promise<Response> {
  const allowed = await permission();
  if (allowed === "denied") throw failure("helper_blocked", BLOCKED);
  // Asking for permission out of nowhere, while a page loads, would only be refused.
  if (allowed === "prompt") throw failure("helper_missing", "This page needs your permission to reach the helper. Open this connection's settings to give it.");
  let response: Response;
  try {
    if (!base && !(await locate())) throw new TypeError("no helper");
    response = await ask(base ?? HELPER_ORIGINS[0], path, init);
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    base = null;
    throw failure("helper_missing", MISSING);
  }
  if (!response.ok) {
    const error = toApiError(await response.json().catch(() => null));
    throw error.code === "forbidden" ? failure("helper_missing", error.message) : error;
  }
  return response;
}

export const helperJson = async <T>(path: string, init?: ApiInit) => (await helperFetch(path, init)).json() as Promise<T>;
