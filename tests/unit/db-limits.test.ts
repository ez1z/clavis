import { describe, expect, test } from 'vitest';
import { isOutOfReads, secondsUntilReadsReset } from '../../src/lib/db/limits.ts';

const D1_MESSAGE =
  "D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.";

describe('isOutOfReads', () => {
  test("knows D1's message, also wrapped by Drizzle", () => {
    expect(isOutOfReads(new Error(D1_MESSAGE))).toBe(true);
    expect(
      isOutOfReads(new Error('Failed query: select 1', { cause: new Error(D1_MESSAGE) })),
    ).toBe(true);
    expect(isOutOfReads(D1_MESSAGE)).toBe(true);
  });

  test('other errors are not', () => {
    expect(isOutOfReads(new Error('D1_ERROR: no such table: programs'))).toBe(false);
    expect(isOutOfReads(undefined)).toBe(false);
    expect(isOutOfReads({ message: 42 })).toBe(false);
  });

  test('stops on an error that is its own cause', () => {
    const error = new Error('loop') as Error & { cause?: unknown };
    error.cause = error;
    expect(isOutOfReads(error)).toBe(false);
  });
});

describe('secondsUntilReadsReset', () => {
  test('counts to the next midnight UTC (05:00 in Ashgabat)', () => {
    expect(secondsUntilReadsReset(Date.UTC(2027, 0, 2, 12, 0, 0))).toBe(12 * 3600);
    expect(secondsUntilReadsReset(Date.UTC(2027, 0, 2, 23, 59, 59, 500))).toBe(1);
    expect(secondsUntilReadsReset(Date.UTC(2027, 0, 3, 0, 0, 0))).toBe(24 * 3600);
  });
});
