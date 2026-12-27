/**
 * Request-time helpers for server pages and endpoints (workerd only).
 */
import { env } from 'cloudflare:workers';
import { createDb, type Db } from './db/client.ts';
import { getDataVersion } from './cache.ts';
import { todayIn } from './dates.ts';

export function getDb(): Db {
  return createDb(env.DB);
}

/** Today in Asia/Ashgabat, `YYYY-MM-DD`. */
export function today(): string {
  return todayIn();
}

/**
 * File storage (R2: logos, photos, nightly backups), or null when it is off.
 * Production has no R2 bucket for now (R2 asks for a card; Eziz, 2026-11-29):
 * no uploads, no pictures, no nightly backup (D1 Time Travel still runs).
 * Adding the `r2_buckets` binding back (DEPLOY.md, "Turning file storage on")
 * turns it all on again.
 */
export function filesBucket(): R2Bucket | null {
  return (env as unknown as { FILES?: R2Bucket }).FILES ?? null;
}

/** The visitor's IP as Cloudflare reports it, for rate limits. */
export function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? 'local';
}

interface SharedValue {
  version: number;
  day: string;
  at: number;
  value: Promise<unknown>;
}
const sharedValues = new Map<string, SharedValue>();
const SHARED_MS = 30 * 60_000;

/**
 * A small lookup that many pages repeat (the study languages, the countries
 * with programs, the Ministry list's countries), kept in this isolate's memory
 * until the data version or the day changes, or for 30 minutes. Saves D1 reads
 * on every page that misses the page cache. Off in `astro dev`.
 */
export async function shared<T>(key: string, compute: () => Promise<T>): Promise<T> {
  if (import.meta.env.DEV) return compute();
  const version = await getDataVersion(env.KV).catch(() => -1);
  const day = today();
  const now = Date.now();
  const hit = sharedValues.get(key);
  if (
    hit &&
    hit.version === version &&
    hit.day === day &&
    now - hit.at < SHARED_MS &&
    version >= 0
  ) {
    return hit.value as Promise<T>;
  }
  const value = compute();
  sharedValues.set(key, { version, day, at: now, value });
  value.catch(() => sharedValues.delete(key));
  return value;
}
