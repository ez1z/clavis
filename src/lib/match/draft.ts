/**
 * Find my match answers without Zod: their shape, the order of
 * the steps, and v1 conversion. Islands import this module; the server-side
 * validation lives in answers.ts, which re-exports all of it.
 */
import type { QuizAnswersV1 } from '../db/schema.ts';
import { FIELDS, type Field } from '../db/values.ts';

export const SUBJECTS = [
  'maths',
  'physics',
  'chemistry',
  'biology',
  'computers',
  'languages',
  'literature',
  'history',
  'art',
  'economics',
] as const;
export const WORK_KINDS = [
  'build',
  'care',
  'business',
  'create',
  'computing',
  'rights',
  'teach',
  'research',
] as const;
export const ACTIVITIES = [
  'sell',
  'program',
  'machine',
  'patient',
  'debate',
  'experiment',
  'survey',
  'draw',
  'explain',
  'house',
  'ledger',
  'bug',
  'device',
  'body',
  'unfair',
  'nature',
  'society',
  'film',
  'children',
  'park',
] as const;
export const REPLIES = ['yes', 'maybe', 'no'] as const;
export const PRIORITIES = [
  'cost',
  'ministry',
  'ranking',
  'short',
  'scholarship',
  'safety',
  'turkmen',
] as const;
export const STUDY_LANGS = ['en', 'ru', 'tr', 'other_after_year', 'any'] as const;
export const ENGLISH_LEVELS = ['beginner', 'basic', 'good', 'fluent'] as const;
export const STARTS = ['this_year', 'next_year', 'unsure'] as const;
export const PLACES = ['big', 'small', 'any'] as const;
export const PRE_YEAR = ['yes', 'if_needed', 'direct'] as const;
export const SCHOLARSHIP = ['full_only', 'partial_ok', 'no'] as const;
export const ROLES = ['student', 'parent'] as const;

export const STEPS = [
  'start',
  'know',
  'majors',
  'subjects',
  'activities_1',
  'activities_2',
  'countries',
  'place',
  'language',
  'scores',
  'preyear',
  'budget',
  'scholarship',
  'priorities',
] as const;
export type StepSlug = (typeof STEPS)[number];

export type Subject = (typeof SUBJECTS)[number];
export type WorkKind = (typeof WORK_KINDS)[number];
export type Activity = (typeof ACTIVITIES)[number];
export type Reply = (typeof REPLIES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type StudyLang = (typeof STUDY_LANGS)[number];
export type EnglishLevel = (typeof ENGLISH_LEVELS)[number];

/** The ten activities shown on one of the two activity screens. */
export function activitiesOn(step: 'activities_1' | 'activities_2'): readonly Activity[] {
  return step === 'activities_1' ? ACTIVITIES.slice(0, 10) : ACTIVITIES.slice(10);
}

/** Limits of the multi-selects. */
export const MAX_PICKS = { fields: 3, subjects: 3, work: 2, priorities: 2, countries: 12 } as const;

/** Score ranges: [min, max, step]. */
export const SCORE_RANGES = {
  ielts: [0, 9, 0.5],
  toefl: [0, 120, 1],
  duolingo: [10, 160, 5],
  sat: [400, 1600, 10],
} as const;
export type TestName = keyof typeof SCORE_RANGES;
export const TESTS = Object.keys(SCORE_RANGES) as TestName[];
export const GRADE_RANGE = [2, 5] as const;

export interface MatchAnswers {
  version: 2;
  role: 'student' | 'parent';
  start: (typeof STARTS)[number];
  knowsMajor: boolean;
  /** Known-major path, up to 3. */
  fields: Field[];
  /** Not-sure path, up to 3. */
  subjects: Subject[];
  /** Saved answers from before the activity questions replaced it. */
  work: WorkKind[];
  /** Not-sure path: replies to the 20 activity questions; omitted rows were left empty. */
  activities?: Partial<Record<Activity, Reply>>;
  countries: string[] | 'any';
  place: (typeof PLACES)[number];
  languages: StudyLang[];
  tests: { ielts?: number; toefl?: number; duolingo?: number; sat?: number };
  /** Only when there is no English test. */
  englishLevel: EnglishLevel | null;
  /** School grade average, 2.0–5.0. */
  grade5: number | null;
  preYear: (typeof PRE_YEAR)[number];
  /** null = not sure, or more than the top step (when budgetMore is true). */
  budgetUsd: number | null;
  /** True only when the student picked "More than the top step" (budgetUsd is null). */
  budgetMore?: true;
  scholarship: (typeof SCHOLARSHIP)[number];
  /** Up to 2. */
  priorities: Priority[];
}

export type Draft = Partial<MatchAnswers> & { version: 2; role: 'student' | 'parent' };

export const onStep = (value: number, [min, max, by]: readonly [number, number, number]) =>
  value >= min &&
  value <= max &&
  Math.abs((value - min) / by - Math.round((value - min) / by)) < 1e-9;

/** A number as people type it: "6,5" or "6.5". */
export function parseNumber(value: string): number | undefined {
  if (!/^\d+([.,]\d+)?$/.test(value)) return undefined;
  return Number(value.replace(',', '.'));
}

/** Old quick-question answers: countries, field, budget and IELTS carry over. */
export function fromV1(v1: QuizAnswersV1): Draft {
  const draft: Draft = { version: 2, role: 'student', ...EMPTY };
  const countries = v1.countries.filter((c) => /^[A-Z]{2}$/.test(c)).slice(0, MAX_PICKS.countries);
  if (countries.length > 0) draft.countries = countries;
  if (v1.field && (FIELDS as readonly string[]).includes(v1.field)) {
    draft.knowsMajor = true;
    draft.fields = [v1.field as Field];
  }
  if (v1.budgetPerYearUsd !== null) draft.budgetUsd = v1.budgetPerYearUsd;
  if (v1.englishTest?.name === 'IELTS') {
    const ielts = parseNumber(v1.englishTest.score.trim());
    if (ielts !== undefined && onStep(ielts, SCORE_RANGES.ielts)) draft.tests = { ielts };
  }
  return draft;
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

/** The steps of this draft's path: majors, or subjects and activities when not sure. */
export function stepsFor(draft: Draft): StepSlug[] {
  const skip: StepSlug[] =
    draft.knowsMajor === false ? ['majors'] : ['subjects', 'activities_1', 'activities_2'];
  return STEPS.filter((s) => !skip.includes(s));
}

/** Where a step sits on the path; a step off the path counts from where it would be. */
function around(draft: Draft, step: StepSlug): { before: StepSlug[]; after: StepSlug[] } {
  const at = STEPS.indexOf(step);
  const path = stepsFor(draft);
  return {
    before: path.filter((s) => STEPS.indexOf(s) < at),
    after: path.filter((s) => STEPS.indexOf(s) > at),
  };
}

export function nextStep(draft: Draft, step: StepSlug): StepSlug | 'results' {
  return around(draft, step).after[0] ?? 'results';
}

export function previousStep(draft: Draft, step: StepSlug): StepSlug | 'start-screen' {
  return around(draft, step).before.at(-1) ?? 'start-screen';
}

const answeredActivities = (step: 'activities_1' | 'activities_2') => (d: Draft) =>
  (d.work?.length ?? 0) > 0 || activitiesOn(step).some((id) => d.activities?.[id] !== undefined);

const answered: Record<StepSlug, (d: Draft) => boolean> = {
  start: (d) => d.start !== undefined,
  know: (d) => d.knowsMajor !== undefined,
  majors: (d) => (d.fields?.length ?? 0) > 0,
  subjects: (d) => (d.subjects?.length ?? 0) > 0,
  activities_1: answeredActivities('activities_1'),
  activities_2: answeredActivities('activities_2'),
  countries: (d) => d.countries !== undefined,
  place: (d) => d.place !== undefined,
  language: (d) => (d.languages?.length ?? 0) > 0,
  // Optional: skipping it is an answer.
  scores: () => true,
  preyear: (d) => d.preYear !== undefined,
  budget: (d) => d.budgetUsd !== undefined,
  scholarship: (d) => d.scholarship !== undefined,
  priorities: (d) => d.priorities !== undefined,
};

/** The first required step not answered yet, or null when every one is. */
export function firstMissingStep(draft: Draft): StepSlug | null {
  return stepsFor(draft).find((s) => !answered[s](draft)) ?? null;
}

/** What a draft holds before anything is answered. */
export const EMPTY = {
  fields: [],
  subjects: [],
  work: [],
  tests: {},
  englishLevel: null,
  grade5: null,
} satisfies Partial<MatchAnswers>;

/** Answers kept on a device, checked only for their shape (the server validates them). */
export function draftFromDevice(value: unknown): Draft | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v['version'] === 2) {
    return (ROLES as readonly unknown[]).includes(v['role'])
      ? ({ ...EMPTY, ...v } as unknown as Draft)
      : null;
  }
  if (!Array.isArray(v['countries'])) return null;
  const test = v['englishTest'] as { name?: unknown; score?: unknown } | null | undefined;
  return fromV1({
    countries: v['countries'].filter((c): c is string => typeof c === 'string'),
    field: typeof v['field'] === 'string' ? v['field'] : null,
    budgetPerYearUsd: typeof v['budgetPerYearUsd'] === 'number' ? v['budgetPerYearUsd'] : null,
    englishTest:
      test && typeof test.name === 'string' && typeof test.score === 'string'
        ? { name: test.name, score: test.score }
        : null,
  });
}
