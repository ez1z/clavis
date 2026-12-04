/**
 * Tuition currency rates (/admin/settings). A program with an official amount
 * in another currency keeps `tuition_per_year_usd` as that amount converted at
 * the rate here, so search, sort and the $12,000 flag work in one currency.
 * Saving a rate converts every such program again in the same batch.
 */
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { currencyRates, programs } from '../db/schema.ts';

/** Sets a rate and brings every program priced in that currency in line with it. */
export function setRateStatements(db: Db, code: string, perUsd: number, rateDate: string) {
  return [
    db
      .insert(currencyRates)
      .values({ code, perUsd, rateDate })
      .onConflictDoUpdate({ target: currencyRates.code, set: { perUsd, rateDate } }),
    db
      .update(programs)
      .set({
        tuitionPerYearUsd: sql`cast(round(${programs.tuitionAmount} / ${perUsd}) as integer)`,
      })
      .where(and(eq(programs.tuitionCurrency, code), isNotNull(programs.tuitionAmount))),
  ] as const;
}

/** How many programs still price their tuition in `code`. */
export async function programsInCurrency(db: Db, code: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(programs)
    .where(eq(programs.tuitionCurrency, code));
  return row?.n ?? 0;
}
