/**
 * Find my match scoring: hard exclusions, the student's chance
 * from their academic band and the program's admission level, a soft score
 * from confirmed facts, and the reasons and warnings each card shows. Pure:
 * candidates come from the query (candidates.ts), nothing here touches D1.
 */
import type { CityFactsView, CompetitivenessView, ProgramCard } from '../db/queries.ts';
import type { ProgramRequirements } from '../db/schema.ts';
import type { Competitiveness, Coverage, TriState } from '../db/values.ts';
import { ieltsEquivalent } from './concordance.ts';
import type { MatchAnswers, Priority } from './draft.ts';
import type { SuggestedMajor } from './interests.ts';
import {
  BAND_SOLID,
  BAND_STRONG,
  DEADLINE_SOON_DAYS,
  ENGLISH_CEILING,
  LONGEST_YEARS,
  MAX_REASONS,
  PRIORITY_WEIGHT,
  RANKING_SCALE,
  SHORTEST_YEARS,
} from './tuning.ts';

export interface MatchCandidate {
  program: ProgramCard;
  requirements: ProgramRequirements;
  /** The program's own level, else its university's; null when not confirmed. */
  competitiveness: CompetitivenessView | null;
  city: CityFactsView;
  /** Confirmed first-year cost in USD; null when tuition is unknown. */
  firstYearUsd: number | null;
  /** True when the university's living cost or its city's estimate is confirmed in USD. */
  livingConfirmed: boolean;
  /** Open scholarships linked by program, university or country. */
  scholarships: { coverage: Coverage; openToTurkmen: TriState }[];
  /** Pre-year programs that lead to this bachelor's. */
  pathways: {
    programId: number;
    level: 'foundation' | 'language';
    years: number;
    ieltsMin: number | null;
  }[];
}

export type AcademicBand = 'strong' | 'solid' | 'basic' | 'unknown';
export type Chance = 'good' | 'ambitious' | 'unknown';
export const DROP_REASONS = [
  'budget',
  'requirement',
  'pre_year',
  'funding',
  'deadline',
  'competitive',
] as const;
export type DropReason = (typeof DROP_REASONS)[number];
export const REASON_CODES = [
  'budget',
  'budget_tuition',
  'direct',
  'language',
  'scholarship',
  'english',
  'big_city',
  'small_city',
  'turkmen',
  'safety',
  'short',
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];
export type Warning =
  | { code: 'cost_unknown' }
  | { code: 'english_low' }
  | { code: 'chance_unknown' }
  | { code: 'needs_pre_year' }
  | { code: 'deadline_soon'; days: number };
export type MatchPath =
  | { kind: 'direct'; totalYears: number }
  | {
      kind: 'pathway';
      preYearProgramId: number;
      level: 'foundation' | 'language';
      totalYears: number;
    };

export interface ScoredProgram {
  candidate: MatchCandidate;
  score: number;
  chance: Chance;
  path: MatchPath;
  reasons: ReasonCode[];
  warnings: Warning[];
}

export interface Ranking {
  ranked: ScoredProgram[];
  dropped: Record<DropReason, number>;
}

export function academicBand(a: Pick<MatchAnswers, 'grade5' | 'tests'>): AcademicBand {
  const grade = a.grade5;
  const sat = a.tests.sat ?? null;
  if (grade === null && sat === null) return 'unknown';
  const atLeast = (band: { grade: number; sat: number }) =>
    (grade !== null && grade >= band.grade) || (sat !== null && sat >= band.sat);
  if (atLeast(BAND_STRONG)) return 'strong';
  if (atLeast(BAND_SOLID)) return 'solid';
  return 'basic';
}

const CHANCES: Record<Competitiveness, Record<AcademicBand, Chance | 'excluded'>> = {
  open: { strong: 'good', solid: 'good', basic: 'good', unknown: 'good' },
  competitive: { strong: 'good', solid: 'good', basic: 'ambitious', unknown: 'ambitious' },
  very_competitive: {
    strong: 'ambitious',
    solid: 'excluded',
    basic: 'excluded',
    unknown: 'ambitious',
  },
};

/** The design's chance table; a program with no confirmed level is "Chance not confirmed". */
export function chanceFor(band: AcademicBand, level: Competitiveness | null): Chance | 'excluded' {
  return level === null ? 'unknown' : CHANCES[level][band];
}

// ---------------------------------------------------------------------------
// English
// ---------------------------------------------------------------------------

type Tests = MatchAnswers['tests'];

/** The student's best IELTS band, from IELTS or (via the published tables) TOEFL or Duolingo. */
function ieltsOf(tests: Tests): number | null {
  const bands = [
    tests.ielts ?? null,
    tests.toefl === undefined ? null : ieltsEquivalent('toefl', tests.toefl),
    tests.duolingo === undefined ? null : ieltsEquivalent('duolingo', tests.duolingo),
  ].filter((b): b is number => b !== null);
  return bands.length > 0 ? Math.max(...bands) : null;
}

/**
 * 'none' = no English minimum is published; 'met' = the student meets one of
 * them; 'missed' = they gave a score and it meets none; 'untested' = minimums
 * exist and the student has no English score yet (never counted as a miss).
 */
function englishCheck(
  r: ProgramRequirements,
  tests: Tests,
): 'none' | 'met' | 'missed' | 'untested' {
  if (r.ieltsMin === null && r.toeflMin === null && r.duolingoMin === null) return 'none';
  const ielts = ieltsOf(tests);
  if (ielts === null && tests.toefl === undefined && tests.duolingo === undefined)
    return 'untested';
  const met =
    (r.ieltsMin !== null && ielts !== null && ielts >= r.ieltsMin) ||
    (r.toeflMin !== null && tests.toefl !== undefined && tests.toefl >= r.toeflMin) ||
    (r.duolingoMin !== null && tests.duolingo !== undefined && tests.duolingo >= r.duolingoMin);
  return met ? 'met' : 'missed';
}

/** Lowest published English minimum as an IELTS band, for the self-rated level warning. */
function lowestEnglishIelts(r: ProgramRequirements): number | null {
  const bands = [
    r.ieltsMin,
    r.toeflMin === null ? null : ieltsEquivalent('toefl', r.toeflMin),
    r.duolingoMin === null ? null : ieltsEquivalent('duolingo', r.duolingoMin),
  ].filter((b): b is number => b !== null);
  return bands.length > 0 ? Math.min(...bands) : null;
}

/** A minimum the student's given score is below; a score they didn't give is never a miss. */
function missesAcademicMinimum(r: ProgramRequirements, a: MatchAnswers): boolean {
  return (
    (r.satMin !== null && a.tests.sat !== undefined && a.tests.sat < r.satMin) ||
    (r.gradeMin5 !== null && a.grade5 !== null && a.grade5 < r.gradeMin5)
  );
}

/**
 * The shortest pre-year the student can start: its own IELTS minimum is met,
 * or there is none, or the student has no English score yet (never a miss).
 */
function shortestPathway(c: MatchCandidate, tests: Tests) {
  const ielts = ieltsOf(tests);
  return (
    c.pathways
      .filter((p) => p.ieltsMin === null || ielts === null || ielts >= p.ieltsMin)
      .sort((a, b) => a.years - b.years || a.programId - b.programId)[0] ?? null
  );
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Reason chips in their usual order; a priority's own chips move to the front. */
const REASON_ORDER: ReasonCode[] = [
  'budget',
  'budget_tuition',
  'direct',
  'language',
  'scholarship',
  'english',
  'big_city',
  'small_city',
  'turkmen',
  'safety',
  'short',
];
const PRIORITY_REASONS: Partial<Record<Priority, ReasonCode[]>> = {
  cost: ['budget', 'budget_tuition'],
  short: ['short', 'direct'],
  scholarship: ['scholarship'],
  safety: ['safety'],
  turkmen: ['turkmen'],
};

interface Kept {
  candidate: MatchCandidate;
  chance: Chance;
  path: MatchPath;
  /** Pre-year path the student only accepts "if there's no other way": ranked after direct ones. */
  laterTier: boolean;
  english: ReturnType<typeof englishCheck>;
  warnings: Warning[];
}

/** Why a program is left out (the first of the design's six rules that applies), or how it's kept. */
function judge(
  c: MatchCandidate,
  a: MatchAnswers,
  band: AcademicBand,
  today: string,
): DropReason | Kept {
  const p = c.program;
  const warnings: Warning[] = [];
  // 1. Budget: only a confirmed cost above it.
  if (a.budgetUsd !== null && c.firstYearUsd !== null && c.firstYearUsd > a.budgetUsd) {
    return 'budget';
  }
  // 2. Published minimums.
  if (missesAcademicMinimum(c.requirements, a)) return 'requirement';
  const english = englishCheck(c.requirements, a.tests);
  // Set by throughPathway() below; the cast keeps TypeScript from narrowing it to 'direct'.
  let path = { kind: 'direct', totalYears: p.durationYears } as MatchPath;
  const throughPathway = () => {
    const pre = shortestPathway(c, a.tests);
    if (!pre) return false;
    path = {
      kind: 'pathway',
      preYearProgramId: pre.programId,
      level: pre.level,
      totalYears: pre.years + p.durationYears,
    };
    return true;
  };
  if (english === 'missed' && (a.preYear === 'direct' || !throughPathway())) return 'requirement';
  // 3. Pre-year required.
  if (p.preYearRequired === 'yes') {
    if (a.preYear === 'direct') return 'pre_year';
    if (path.kind === 'direct' && !throughPathway() && c.pathways.length > 0) return 'requirement';
  }
  if (path.kind === 'pathway' || p.preYearRequired === 'yes')
    warnings.push({ code: 'needs_pre_year' });
  // 4. Full funding only.
  if (
    a.scholarship === 'full_only' &&
    !c.scholarships.some((s) => s.coverage === 'full' && s.openToTurkmen === 'yes')
  ) {
    return 'funding';
  }
  // 5. Deadline.
  const deadline = p.applicationDeadline;
  if (deadline !== null) {
    const days = daysBetween(today, deadline);
    if (days < 0 && a.start === 'this_year') return 'deadline';
    if (days >= 0 && days <= DEADLINE_SOON_DAYS) warnings.push({ code: 'deadline_soon', days });
  }
  // 6. Competitiveness (the MIT rule).
  const chance = chanceFor(band, c.competitiveness?.level ?? null);
  if (chance === 'excluded') return 'competitive';
  if (chance === 'unknown') warnings.push({ code: 'chance_unknown' });
  if (c.firstYearUsd === null) warnings.push({ code: 'cost_unknown' });
  if (english === 'untested' && path.kind === 'direct' && a.englishLevel !== null) {
    const minBand = lowestEnglishIelts(c.requirements);
    if (minBand !== null && minBand > ENGLISH_CEILING[a.englishLevel]) {
      warnings.push({ code: 'english_low' });
    }
  }
  const laterTier = a.preYear === 'if_needed' && warnings.some((w) => w.code === 'needs_pre_year');
  return { candidate: c, chance, path, laterTier, english, warnings };
}

function reasonsFor(k: Kept, a: MatchAnswers): ReasonCode[] {
  const c = k.candidate;
  const p = c.program;
  const wantsGrant = a.scholarship !== 'no' || a.priorities.includes('scholarship');
  const confirmed = new Set<ReasonCode>();
  if (a.budgetUsd !== null && c.firstYearUsd !== null && c.firstYearUsd <= a.budgetUsd) {
    confirmed.add(c.livingConfirmed ? 'budget' : 'budget_tuition');
  }
  if (k.path.kind === 'direct' && p.preYearRequired === 'no') confirmed.add('direct');
  if (!a.languages.includes('any') && (a.languages as string[]).includes(p.languageOfStudy)) {
    confirmed.add('language');
  }
  if (wantsGrant && c.scholarships.some((s) => s.openToTurkmen === 'yes')) {
    confirmed.add('scholarship');
  }
  if (k.english === 'met') confirmed.add('english');
  const size = c.city.size?.value;
  if (a.place === 'big' && size === 'big') confirmed.add('big_city');
  if (a.place === 'small' && (size === 'small_town' || size === 'city'))
    confirmed.add('small_city');
  if (c.city.turkmenStudents?.value === 'many') confirmed.add('turkmen');
  if (c.city.safety?.value === 'lower_concern') confirmed.add('safety');
  if (k.path.totalYears <= SHORTEST_YEARS) confirmed.add('short');

  const first = a.priorities.flatMap((pr) => PRIORITY_REASONS[pr] ?? []);
  return [...new Set([...first, ...REASON_ORDER])]
    .filter((r) => confirmed.has(r))
    .slice(0, MAX_REASONS);
}

/** Soft factors, each 0–1; unknown data gives 0. */
function factors(
  k: Kept,
  a: MatchAnswers,
  costReference: number | null,
  majorWeight: (field: string | null) => number | null,
): { priority: Partial<Record<Priority, number>>; other: number[] } {
  const c = k.candidate;
  const p = c.program;
  const cost =
    c.firstYearUsd !== null && costReference !== null && costReference > 0
      ? clamp01(1 - c.firstYearUsd / costReference)
      : 0;
  const ranking =
    p.provider.ranking !== null ? clamp01(1 - (p.provider.ranking - 1) / RANKING_SCALE) : 0;
  const wantsGrant = a.scholarship !== 'no' || a.priorities.includes('scholarship');
  const best = wantsGrant
    ? c.scholarships
        .filter((s) => s.openToTurkmen === 'yes')
        .reduce((n, s) => Math.max(n, s.coverage === 'full' ? 1 : 0.5), 0)
    : 0;
  const safety = { lower_concern: 1, medium: 0.5, higher_concern: 0 }[
    c.city.safety?.value ?? 'higher_concern'
  ];
  const turkmen = { many: 1, some: 0.5, few: 0 }[c.city.turkmenStudents?.value ?? 'few'];
  const short = clamp01((LONGEST_YEARS - k.path.totalYears) / (LONGEST_YEARS - SHORTEST_YEARS));

  const other: number[] = [{ good: 1, ambitious: 0.5, unknown: 0 }[k.chance]];
  const size = c.city.size?.value;
  if (a.place === 'big') other.push(size === 'big' ? 1 : 0);
  if (a.place === 'small') other.push(size === 'small_town' || size === 'city' ? 1 : 0);
  const fit = majorWeight(p.field);
  if (fit !== null) other.push(fit);

  return {
    priority: {
      cost,
      ministry: p.provider.ministryStatus === 'approved' ? 1 : 0,
      ranking,
      short,
      scholarship: best,
      safety: c.city.safety ? safety : 0,
      turkmen: c.city.turkmenStudents ? turkmen : 0,
    },
    other,
  };
}

export function rankPrograms(
  candidates: MatchCandidate[],
  answers: MatchAnswers,
  { today, majors }: { today: string; majors: SuggestedMajor[] },
): Ranking {
  const dropped = Object.fromEntries(DROP_REASONS.map((r) => [r, 0])) as Record<DropReason, number>;
  const band = academicBand(answers);
  const kept: Kept[] = [];
  for (const c of candidates) {
    const verdict = judge(c, answers, band, today);
    if (typeof verdict === 'string') dropped[verdict] += 1;
    else kept.push(verdict);
  }

  // Cost is measured against the budget, or else against the dearest confirmed match.
  const costs = kept.map((k) => k.candidate.firstYearUsd).filter((n): n is number => n !== null);
  const costReference = answers.budgetUsd ?? (costs.length > 0 ? Math.max(...costs) : null);
  const topPoints = Math.max(0, ...majors.map((m) => m.points));
  const majorWeight = (field: string | null) => {
    if (answers.knowsMajor || topPoints === 0) return null;
    const major = majors.find((m) => m.field === field);
    return major ? major.points / topPoints : 0;
  };

  const scored = kept.map((k) => {
    const f = factors(k, answers, costReference, majorWeight);
    const score =
      Object.entries(f.priority).reduce(
        (sum, [name, value]) =>
          sum + value * (answers.priorities.includes(name as Priority) ? PRIORITY_WEIGHT : 1),
        0,
      ) + f.other.reduce((sum, v) => sum + v, 0);
    return {
      kept: k,
      scored: {
        candidate: k.candidate,
        score,
        chance: k.chance,
        path: k.path,
        reasons: reasonsFor(k, answers),
        warnings: k.warnings,
      },
    };
  });

  const approved = (s: ScoredProgram) =>
    s.candidate.program.provider.ministryStatus === 'approved' ? 0 : 1;
  const deadline = (s: ScoredProgram) => s.candidate.program.applicationDeadline ?? '9999-12-31';
  scored.sort(
    (x, y) =>
      Number(x.kept.laterTier) - Number(y.kept.laterTier) ||
      Number(x.kept.candidate.firstYearUsd === null) -
        Number(y.kept.candidate.firstYearUsd === null) ||
      y.scored.score - x.scored.score ||
      approved(x.scored) - approved(y.scored) ||
      deadline(x.scored).localeCompare(deadline(y.scored)) ||
      x.scored.candidate.program.name.text.localeCompare(y.scored.candidate.program.name.text),
  );
  return { ranked: scored.map((s) => s.scored), dropped };
}
