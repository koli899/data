import { uuid } from "./id";
import type { EngineId } from "./metadata";

/**
 * Databases that the app's own server never sees. Everything about them stays in the browser and,
 * for a live one, in the helper: a small program that runs on the same computer.
 *
 * - helper: a live database, reached through the helper
 * - copy: a backup file, opened by a PostgreSQL that runs inside the browser
 * - structure: tables and relationships that someone pasted, without any rows
 */
export type LocalKind = "helper" | "copy" | "structure";

export const isLocalId = (id: string) => id.startsWith("local-");
export const newLocalId = () => `local-${uuid()}`;

/** The helper takes the first of these that is free. The page's security policy allows these and no others. */
export const HELPER_PORTS = [4983, 4984, 4985];
export const HELPER_ORIGINS = HELPER_PORTS.map((port) => `http://127.0.0.1:${port}`);
/** Raise it when the page and the helper stop understanding each other. */
export const HELPER_PROTOCOL = 1;
export const HELPER_NAME = "usequery-connect";
export const CODE_HEADER = "x-usequery-code";

export type HelperHello = { name: typeof HELPER_NAME; protocol: number; version: string; /** Started with --allow-writes. */ writes: boolean };
export type FoundDatabase = { engine: EngineId; port: number; version: string | null };

/** No I, L, O or U: they are easy to misread, and this code may be typed by hand. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** 80 random bits. Only a page that knows the code can use the helper. */
export function newCode(): string {
  const picks = crypto.getRandomValues(new Uint8Array(16));
  return [...picks].map((n, i) => (i && i % 4 === 0 ? "-" : "") + ALPHABET[n % 32]).join("");
}
export const CODE_PATTERN = /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/;

/** A statement in a backup that couldn't be run. */
export type SkippedStep = { sql: string; reason: string };
export type LoadedCopy = { data: Blob; extensions: string[]; skipped: SkippedStep[]; /** How many more there were. */ more: number };

/** Between the page and the worker that holds a copy. */
export type CopyRequest = { id: number } & (
  | { type: "load"; file: Blob }
  | { type: "open"; data: Blob; extensions: string[] }
  | { type: "call"; method: string; action: string; input: unknown }
  | { type: "export"; input: unknown }
);
export type CopyReply = { id: number } & (
  | { progress: number }
  | { piece: string }
  | { done: true; result?: unknown; failed?: { status: number; body: import("./errors").ApiErrorBody } }
);
