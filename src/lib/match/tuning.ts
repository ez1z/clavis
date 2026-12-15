/**
 * Every number Find my match is tuned by, in one place (docs/superpowers
 * specs: "my calls"), so they can change without touching the logic.
 */

/** Admin suggestion from rankings: best position up to this is "very competitive"… */
export const SUGGEST_VERY = 100;
/** …up to this "competitive"; any other ranked position "open". */
export const SUGGEST_COMPETITIVE = 500;

/** Budget answers in USD a year (plus "more" and "not sure", which set no limit). */
export const BUDGET_STEPS = [5_000, 10_000, 15_000, 25_000] as const;
