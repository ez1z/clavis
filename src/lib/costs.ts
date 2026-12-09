/**
 * The full cost of a program's first year: tuition, living costs and the
 * government visa and permit fees, each in its own currency and in USD.
 * A part that isn't confirmed is never guessed: the total then counts only
 * the confirmed parts and says it is incomplete.
 */
import { tuitionToUsd } from './format.ts';

export const COST_PARTS = ['tuition', 'living', 'visa'] as const;
export type CostPart = (typeof COST_PARTS)[number];

export interface CostAmount {
  /** Whole units of `currency`. */
  amount: number;
  /** ISO 4217 code. */
  currency: string;
}

export interface CostLine {
  part: CostPart;
  /** Null: not confirmed. */
  local: CostAmount | null;
  /** Null: not confirmed, or no rate for its currency. */
  usd: number | null;
}

export interface FullCost {
  lines: CostLine[];
  /** Sum of the lines with a USD amount. */
  knownUsd: number;
  /** Every part has a USD amount. */
  complete: boolean;
  /** Parts left out of `knownUsd`. */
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
  if (!local) return { part, local: null, usd: usd ?? null };
  return { part, local, usd: usd ?? tuitionToUsd(local.amount, local.currency, perUsd) };
}

export function fullCost(lines: CostLine[]): FullCost {
  const missing = lines.filter((l) => l.usd === null).map((l) => l.part);
  const knownUsd = lines.reduce((sum, l) => sum + (l.usd ?? 0), 0);
  const currencies = new Set(lines.map((l) => l.local?.currency ?? null));
  const [only] = [...currencies];
  const local =
    missing.length === 0 && currencies.size === 1 && only && only !== 'USD'
      ? { amount: lines.reduce((sum, l) => sum + (l.local?.amount ?? 0), 0), currency: only }
      : null;
  return { lines, knownUsd, complete: missing.length === 0, missing, local };
}
