/**
 * The full cost of a program's first year: tuition, living costs and the
 * government visa and permit fees, each in its own currency and in USD.
 * A part that isn't confirmed is never guessed: the total then counts only
 * the confirmed parts and says it is incomplete. Living costs may be a range
 * (as a university or source gives it), which makes the total a range too.
 */
import { tuitionToUsd } from './format.ts';

export const COST_PARTS = ['tuition', 'living', 'visa'] as const;
export type CostPart = (typeof COST_PARTS)[number];

export interface CostAmount {
  /** Whole units of `currency`; the low end of a range. */
  amount: number;
  /** The high end of a range; absent for one figure. */
  max?: number | null;
  /** ISO 4217 code. */
  currency: string;
}

export interface CostLine {
  part: CostPart;
  /** Null: not confirmed. */
  local: CostAmount | null;
  /** Null: not confirmed, or no rate for its currency. */
  usd: number | null;
  /** High end in USD, same as `usd` without a range. */
  usdMax: number | null;
}

export interface FullCost {
  lines: CostLine[];
  /** Sum of the lines with a USD amount (low ends). */
  knownUsd: number;
  /** Sum of the high ends; equals `knownUsd` without ranges. */
  knownUsdMax: number;
  /** Every part has a USD amount. */
  complete: boolean;
  /** Parts left out of the total. */
  missing: CostPart[];
  /** The total in local money too, when every part is confirmed in the same non-USD currency. */
  local: CostAmount | null;
}

/** A cost line, converted to USD with `perUsd` units of its currency for 1 USD. */
export function costLine(
  part: CostPart,
  local: CostAmount | null,
  perUsd: number | null | undefined,
  usd?: number | null,
): CostLine {
  if (!local) return { part, local: null, usd: usd ?? null, usdMax: usd ?? null };
  const low = usd ?? tuitionToUsd(local.amount, local.currency, perUsd);
  const high =
    typeof local.max === 'number' ? tuitionToUsd(local.max, local.currency, perUsd) : low;
  return { part, local, usd: low, usdMax: low === null ? null : (high ?? low) };
}

/** A monthly figure (or range) as a year: 12 months, the way universities count it. */
export function yearOfMonths(month: { min: number; max: number | null }, currency: string) {
  return {
    amount: month.min * 12,
    max: month.max === null || month.max === month.min ? null : month.max * 12,
    currency,
  };
}

interface Rated {
  currency: string;
  rate: { perUsd: number } | null;
}

/** The living-costs line from a monthly figure (or range); null: not confirmed. */
export function livingLine(living: (Rated & { min: number; max: number | null }) | null): CostLine {
  return costLine(
    'living',
    living ? yearOfMonths({ min: living.min, max: living.max }, living.currency) : null,
    living?.rate?.perUsd,
  );
}

/** The visa and permit fees line; null: not confirmed. */
export function visaLine(visa: (Rated & { amount: number }) | null): CostLine {
  return costLine(
    'visa',
    visa ? { amount: visa.amount, currency: visa.currency } : null,
    visa?.rate?.perUsd,
  );
}

export function fullCost(lines: CostLine[]): FullCost {
  const missing = lines.filter((l) => l.usd === null).map((l) => l.part);
  const knownUsd = lines.reduce((sum, l) => sum + (l.usd ?? 0), 0);
  const knownUsdMax = lines.reduce((sum, l) => sum + (l.usdMax ?? l.usd ?? 0), 0);
  const currencies = new Set(lines.map((l) => l.local?.currency ?? null));
  const [only] = [...currencies];
  let local: CostAmount | null = null;
  if (missing.length === 0 && currencies.size === 1 && only && only !== 'USD') {
    const amount = lines.reduce((sum, l) => sum + (l.local?.amount ?? 0), 0);
    const max = lines.reduce((sum, l) => sum + (l.local?.max ?? l.local?.amount ?? 0), 0);
    local = { amount, max: max === amount ? null : max, currency: only };
  }
  return { lines, knownUsd, knownUsdMax, complete: missing.length === 0, missing, local };
}
