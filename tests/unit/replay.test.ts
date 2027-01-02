/**
 * Replay protection for Telegram Login Widget data in D1: atomic insert,
 * concurrent races, expired-but-uncleaned rows, cleanup and failure handling.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { cleanupUsedSignIns, markUsedInD1 } from '../../src/lib/auth/replay.ts';
import type { Db } from '../../src/lib/db/client.ts';
import { createTestDb, type TestDb } from './db/test-db.ts';

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb({ seed: false });
}, 60_000);

afterAll(async () => {
  await t.dispose();
});

describe('markUsedInD1', () => {
  test('first use returns true, second returns false', async () => {
    const markUsed = markUsedInD1(
      () => t.db,
      () => 1_000_000,
    );
    expect(await markUsed('tg-used:once', 3600)).toBe(true);
    expect(await markUsed('tg-used:once', 3600)).toBe(false);
  });

  test('ten concurrent calls with one key return true exactly once', async () => {
    const markUsed = markUsedInD1(
      () => t.db,
      () => 1_000_000,
    );
    const results = await Promise.all(
      Array.from({ length: 10 }, () => markUsed('tg-used:race', 3600)),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(results.filter((r) => !r)).toHaveLength(9);
  });

  test('an expired row that has not been cleaned up is still refused', async () => {
    let clock = 1_000_000;
    const markUsed = markUsedInD1(
      () => t.db,
      () => clock,
    );
    expect(await markUsed('tg-used:stale', 60)).toBe(true);
    clock += 120_000;
    expect(await markUsed('tg-used:stale', 60)).toBe(false);
  });

  test('cleanup removes only expired rows and returns how many were deleted', async () => {
    await t.d1.prepare('delete from used_sign_ins').run();
    const base = 2_000_000;
    const markUsed = markUsedInD1(
      () => t.db,
      () => base,
    );
    expect(await markUsed('tg-used:expired-1', 10)).toBe(true);
    expect(await markUsed('tg-used:expired-2', 20)).toBe(true);
    expect(await markUsed('tg-used:at-boundary', 30)).toBe(true);
    expect(await markUsed('tg-used:still-valid', 3600)).toBe(true);

    expect(await cleanupUsedSignIns(t.db, base + 30_000)).toBe(2);
    expect(await markUsed('tg-used:at-boundary', 3600)).toBe(false);
    expect(await markUsed('tg-used:still-valid', 3600)).toBe(false);
    expect(await markUsed('tg-used:expired-1', 3600)).toBe(true);
  });

  test('a broken db rejects instead of returning true', async () => {
    const brokenDb = {
      insert: () => ({
        values: () => ({
          onConflictDoNothing: () => ({
            returning: () => Promise.reject(new Error('D1 unavailable')),
          }),
        }),
      }),
    } as unknown as Db;
    const markUsed = markUsedInD1(() => brokenDb);
    await expect(markUsed('tg-used:broken', 3600)).rejects.toThrow('D1 unavailable');
  });
});
