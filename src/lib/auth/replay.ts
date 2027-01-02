/**
 * Replay protection for Telegram Login Widget data, stored in D1 instead of KV
 * so sign-in does not depend on the daily KV write limit.
 */
import { lt } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { usedSignIns } from '../db/schema.ts';
import type { MarkUsed } from './telegram-plugin.ts';

/**
 * Atomically records a Login Widget key in D1. Returns true only when this call
 * inserted the row; an existing row (even if expired and not yet cleaned)
 * returns false, and database errors propagate.
 */
export function markUsedInD1(getDb: () => Db, now = Date.now): MarkUsed {
  return async (key, ttlSeconds) => {
    const expiresAt = new Date(now() + ttlSeconds * 1000);
    const inserted = await getDb()
      .insert(usedSignIns)
      .values({ key, expiresAt })
      .onConflictDoNothing()
      .returning({ key: usedSignIns.key });
    return inserted.length > 0;
  };
}

/** Removes expired rows from `used_sign_ins` (run by the 23:00 cron). */
export async function cleanupUsedSignIns(db: Db, now = Date.now()): Promise<number> {
  const deleted = await db
    .delete(usedSignIns)
    .where(lt(usedSignIns.expiresAt, new Date(now)))
    .returning({ key: usedSignIns.key });
  return deleted.length;
}
