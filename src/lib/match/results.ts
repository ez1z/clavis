/**
 * Find my match results (design 5.6): suggested majors on the not-sure path,
 * the ranked programs (a page at a time), the universities they belong to,
 * and, when nothing is left, the one change that would bring most back.
 */
import type { Lang } from '../../i18n/config.ts';
import type { Db } from '../db/client.ts';
import type { ProviderSummary } from '../db/queries.ts';
import type { Field } from '../db/values.ts';
import { availableFields, coarseFilters, loadCandidates } from './candidates.ts';
import type { MatchAnswers } from './draft.ts';
import { suggestMajors, type SuggestedMajor } from './interests.ts';
import { rankPrograms, type DropReason, type MatchCandidate, type ScoredProgram } from './score.ts';
import { BUDGET_STEPS, RESULTS_PAGE_SIZE } from './tuning.ts';

/** At most this many universities in "Universities in your matches". */
export const UNIVERSITIES_SHOWN = 6;

export interface UniversityInMatches {
  provider: ProviderSummary;
  count: number;
}

/** The change that would bring back the most programs; null when none would. */
export type Relaxation =
  | { kind: 'budget'; budgetUsd: number | null; more: number }
  | { kind: 'pre_year'; more: number }
  | null;

export interface MatchResults {
  /** [] on the known-major path. */
  majors: SuggestedMajor[];
  /** The requested page. */
  programs: ScoredProgram[];
  total: number;
  hasMore: boolean;
  /** From all ranked programs, most matches first. */
  universities: UniversityInMatches[];
  dropped: Record<DropReason, number>;
  /** Only when nothing matched. */
  relaxation: Relaxation;
}

function universitiesOf(ranked: ScoredProgram[]): UniversityInMatches[] {
  const byProvider = new Map<string, UniversityInMatches>();
  for (const s of ranked) {
    const provider = s.candidate.program.provider;
    const key = `${provider.type}:${provider.id}`;
    const entry = byProvider.get(key) ?? { provider, count: 0 };
    entry.count += 1;
    byProvider.set(key, entry);
  }
  // Most matches first; the order of the ranking breaks ties (best program first).
  return [...byProvider.values()].sort((a, b) => b.count - a.count).slice(0, UNIVERSITIES_SHOWN);
}

/** The next budget step (no limit after the top one), or accepting a pre-year: whichever brings more back. */
function relaxationFor(
  candidates: MatchCandidate[],
  answers: MatchAnswers,
  opts: { today: string; majors: SuggestedMajor[]; focus: (s: ScoredProgram[]) => ScoredProgram[] },
): Relaxation {
  const count = (a: MatchAnswers) => opts.focus(rankPrograms(candidates, a, opts).ranked).length;
  const options: Exclude<Relaxation, null>[] = [];
  if (answers.budgetUsd !== null) {
    const budgetUsd = BUDGET_STEPS.find((step) => step > (answers.budgetUsd ?? 0)) ?? null;
    options.push({ kind: 'budget', budgetUsd, more: count({ ...answers, budgetUsd }) });
  }
  if (answers.preYear !== 'yes') {
    options.push({ kind: 'pre_year', more: count({ ...answers, preYear: 'yes' }) });
  }
  const best = options.sort((a, b) => b.more - a.more)[0];
  return best && best.more > 0 ? best : null;
}

export async function findMatchResults(
  db: Db,
  answers: MatchAnswers,
  opts: {
    lang: Lang;
    today: string;
    page?: number;
    pageSize?: number;
    focusField?: Field | null;
    cache?: Cache;
    cacheKeyBase?: string;
  },
): Promise<MatchResults> {
  const { today, page = 1, pageSize = RESULTS_PAGE_SIZE, focusField = null } = opts;
  const majors = answers.knowsMajor
    ? []
    : suggestMajors(answers.subjects, answers.work, await availableFields(db));
  const candidates = await loadCandidates(db, coarseFilters(answers, majors), opts);
  const focus = (ranked: ScoredProgram[]) =>
    focusField ? ranked.filter((s) => s.candidate.program.field === focusField) : ranked;
  const { ranked, dropped } = rankPrograms(candidates, answers, { today, majors });
  const shown = focus(ranked);
  const start = (Math.max(1, page) - 1) * pageSize;
  return {
    majors,
    programs: shown.slice(start, start + pageSize),
    total: shown.length,
    hasMore: shown.length > start + pageSize,
    universities: universitiesOf(shown),
    dropped,
    relaxation:
      shown.length === 0 ? relaxationFor(candidates, answers, { today, majors, focus }) : null,
  };
}
