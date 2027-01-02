/**
 * D1's free plan allows a fixed number of rows read a day for the whole account.
 * Once they are used up, every query that reads a row fails until midnight UTC
 * (05:00 in Ashgabat), so pages say so instead of "Something went wrong", and the
 * page cache may serve an older copy (lib/cache.ts).
 */

/** D1's message: "Your account has exceeded D1's free tier daily row read limit. …" */
const OUT_OF_READS = /exceeded D1's free tier daily row read limit/i;

/** Whether `error`, or an error it wraps (Drizzle's "Failed query" keeps D1's in `cause`), is D1 out of reads. */
export function isOutOfReads(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current !== null && current !== undefined && !seen.has(current)) {
    seen.add(current);
    const message =
      current instanceof Error
        ? current.message
        : typeof current === 'string'
          ? current
          : typeof current === 'object' && 'message' in current
            ? String((current as { message: unknown }).message)
            : '';
    if (OUT_OF_READS.test(message)) return true;
    current =
      typeof current === 'object' && 'cause' in current
        ? (current as { cause: unknown }).cause
        : undefined;
  }
  return false;
}

/** Seconds until D1's daily limits start again (midnight UTC), at least one. */
export function secondsUntilReadsReset(now = Date.now()): number {
  const next = new Date(now);
  next.setUTCHours(24, 0, 0, 0);
  return Math.max(1, Math.ceil((next.getTime() - now) / 1000));
}

/**
 * Set on the error page's response when D1 is out of reads, so the page cache can
 * serve an older copy of the page than it would after other errors.
 */
export const OUT_OF_READS_HEADER = 'X-Clavis-Out-Of-Reads';
