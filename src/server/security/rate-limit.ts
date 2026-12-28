import "server-only";
import { AppError } from "../http/errors";

type Bucket = { tokens: number; updated: number };
const buckets: Map<string, Bucket> = ((globalThis as { __quarryBuckets?: Map<string, Bucket> }).__quarryBuckets ??= new Map());

export const LIMITS = {
  auth: { capacity: 10, perMinute: 10 },
  connect: { capacity: 15, perMinute: 20 },
  query: { capacity: 40, perMinute: 120 },
  read: { capacity: 200, perMinute: 600 },
  export: { capacity: 6, perMinute: 6 },
} as const;
export type LimitName = keyof typeof LIMITS;

/** Token bucket held in memory. Move it to Redis when running more than one node. */
export function rateLimit(name: LimitName, subject: string) {
  const { capacity, perMinute } = LIMITS[name];
  const now = Date.now();
  const id = `${name}:${subject}`;
  const bucket = buckets.get(id) ?? { tokens: capacity, updated: now };
  bucket.tokens = Math.min(capacity, bucket.tokens + ((now - bucket.updated) / 60_000) * perMinute);
  bucket.updated = now;
  buckets.set(id, bucket);
  if (buckets.size > 10_000) for (const [k, b] of buckets) if (now - b.updated > 120_000) buckets.delete(k);
  if (bucket.tokens < 1) {
    const wait = Math.ceil(((1 - bucket.tokens) / perMinute) * 60);
    throw new AppError("rate_limited", `Too many requests. Try again in ${wait} second${wait === 1 ? "" : "s"}.`);
  }
  bucket.tokens -= 1;
}
