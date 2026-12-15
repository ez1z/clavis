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

/** Academic band: grade average out of 5, or SAT (design 5.4). */
export const BAND_STRONG = { grade: 4.6, sat: 1350 } as const;
export const BAND_SOLID = { grade: 4.0, sat: 1100 } as const;

/** The student's two priorities count this many times; every other factor once. */
export const PRIORITY_WEIGHT = 3;
/** A confirmed deadline this close shows a warning. */
export const DEADLINE_SOON_DAYS = 30;
/** Rankings: position 1 scores 1, this position or worse 0. */
export const RANKING_SCALE = 1000;
/** Shortest path: this many years in total scores 1, the longest 0. */
export const SHORTEST_YEARS = 3;
export const LONGEST_YEARS = 6;

export const RESULTS_PAGE_SIZE = 10;
export const HOME_MATCHES = 3;
/** Most candidates the query returns before scoring. */
export const CANDIDATE_CAP = 500;
/** At most this many reason chips on a card. */
export const MAX_REASONS = 3;
