/**
 * Find my match answers: the versioned shape kept in
 * localStorage, the profile and the flow's session cookie, the order of the
 * steps, and how each step's form is read. Pure: no DB, no browser.
 */
import { z } from 'zod';
import type { MessageKey } from '../../i18n/index.ts';
import { FIELDS } from '../db/values.ts';
import {
  ACTIVITIES,
  activitiesOn,
  EMPTY,
  ENGLISH_LEVELS,
  fromV1,
  GRADE_RANGE,
  MAX_PICKS,
  onStep,
  parseNumber,
  PLACES,
  PRE_YEAR,
  PRIORITIES,
  REPLIES,
  ROLES,
  SCHOLARSHIP,
  SCORE_RANGES,
  STARTS,
  STUDY_LANGS,
  SUBJECTS,
  TESTS,
  WORK_KINDS,
  firstMissingStep,
  type Activity,
  type Draft,
  type EnglishLevel,
  type MatchAnswers,
  type Reply,
  type StepSlug,
  type TestName,
} from './draft.ts';
import { BUDGET_STEPS } from './tuning.ts';

export * from './draft.ts';

const score = (name: TestName) =>
  z.number().refine((n) => onStep(n, SCORE_RANGES[name]), { message: 'out of range' });
const grade = z.number().min(GRADE_RANGE[0]).max(GRADE_RANGE[1]);
const country = z.string().regex(/^[A-Z]{2}$/);

const reply = z.enum(REPLIES).optional();
const activitiesSchema = z
  .object(Object.fromEntries(ACTIVITIES.map((a) => [a, reply])) as Record<Activity, typeof reply>)
  .strict()
  .optional();

const shape = {
  version: z.literal(2),
  role: z.enum(ROLES),
  start: z.enum(STARTS),
  knowsMajor: z.boolean(),
  fields: z.array(z.enum(FIELDS)).max(MAX_PICKS.fields),
  subjects: z.array(z.enum(SUBJECTS)).max(MAX_PICKS.subjects),
  work: z.array(z.enum(WORK_KINDS)).max(MAX_PICKS.work),
  activities: activitiesSchema,
  countries: z.union([z.literal('any'), z.array(country).min(1).max(MAX_PICKS.countries)]),
  place: z.enum(PLACES),
  languages: z.array(z.enum(STUDY_LANGS)).min(1).max(STUDY_LANGS.length),
  tests: z
    .object({
      ielts: score('ielts').optional(),
      toefl: score('toefl').optional(),
      duolingo: score('duolingo').optional(),
      sat: score('sat').optional(),
    })
    .strict(),
  englishLevel: z.enum(ENGLISH_LEVELS).nullable(),
  grade5: grade.nullable(),
  preYear: z.enum(PRE_YEAR),
  budgetUsd: z.number().int().min(0).max(1_000_000).nullable(),
  budgetMore: z.literal(true).optional(),
  scholarship: z.enum(SCHOLARSHIP),
  priorities: z.array(z.enum(PRIORITIES)).max(MAX_PICKS.priorities),
};

export const matchAnswersSchema = z.object(shape).strict();

/** Every answer optional except version and role; lists and scores default to empty. */
export const draftSchema = z
  .object({
    ...shape,
    start: shape.start.optional(),
    knowsMajor: shape.knowsMajor.optional(),
    fields: shape.fields.default([]),
    subjects: shape.subjects.default([]),
    work: shape.work.default([]),
    countries: shape.countries.optional(),
    place: shape.place.optional(),
    languages: shape.languages.optional(),
    tests: shape.tests.default({}),
    englishLevel: shape.englishLevel.default(null),
    grade5: shape.grade5.default(null),
    preYear: shape.preYear.optional(),
    budgetUsd: shape.budgetUsd.optional(),
    scholarship: shape.scholarship.optional(),
    priorities: shape.priorities.optional(),
  })
  .strict();

const v1Schema = z.object({
  countries: z.array(z.string()),
  field: z.string().nullable(),
  budgetPerYearUsd: z.number().int().min(0).max(1_000_000).nullable(),
  englishTest: z.object({ name: z.string(), score: z.string() }).nullable(),
});

/** Answers from storage: a v2 draft, or v1 answers converted; anything else is null. */
export function readStored(value: unknown): Draft | null {
  if (value && typeof value === 'object' && 'version' in value) {
    const v2 = draftSchema.safeParse(value);
    // Zod marks optional keys `| undefined`; a parsed draft never holds one.
    return v2.success ? (v2.data as Draft) : null;
  }
  const v1 = v1Schema.safeParse(value);
  return v1.success ? fromV1(v1.data) : null;
}

export function isComplete(draft: Draft): draft is MatchAnswers & Draft {
  return firstMissingStep(draft) === null && matchAnswersSchema.safeParse(draft).success;
}

// ---------------------------------------------------------------------------
// Reading a step's form
// ---------------------------------------------------------------------------

type Errors = Partial<Record<string, MessageKey>>;
type StepResult = { draft: Draft } | { errors: Errors };

const textOf = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};
const listOf = (form: FormData, name: string): string[] => [
  ...new Set(
    form
      .getAll(name)
      .filter((v): v is string => typeof v === 'string')
      .map((v) => v.trim())
      .filter(Boolean),
  ),
];
const isOn = (form: FormData, name: string) => ['on', '1', 'yes'].includes(textOf(form, name));

function oneOf<T extends string>(
  form: FormData,
  name: string,
  values: readonly T[],
  errors: Errors,
): T | undefined {
  const value = textOf(form, name);
  if (value === '') errors[name] = 'match.error.pickOne';
  else if (!(values as readonly string[]).includes(value)) errors[name] = 'match.error.choice';
  else return value as T;
  return undefined;
}

function picks<T extends string>(
  form: FormData,
  name: string,
  values: readonly T[],
  { min, max }: { min: number; max: number },
  errors: Errors,
): T[] {
  const list = listOf(form, name);
  if (list.some((v) => !(values as readonly string[]).includes(v)))
    errors[name] = 'match.error.choice';
  else if (list.length > max) errors[name] = 'match.error.tooMany';
  else if (list.length < min) errors[name] = 'match.error.pickOne';
  return list as T[];
}

/** Reads one step's form into the draft, or says what to fix. */
export function applyStep(draft: Draft, step: StepSlug, form: FormData): StepResult {
  const errors: Errors = {};
  const next: Draft = { ...EMPTY, ...draft };
  switch (step) {
    case 'start': {
      const role = textOf(form, 'role');
      if ((ROLES as readonly string[]).includes(role)) next.role = role as Draft['role'];
      {
        const value = oneOf(form, 'start', STARTS, errors);
        if (value) next.start = value;
      }
      break;
    }
    case 'know': {
      const value = oneOf(form, 'knowsMajor', ['yes', 'no'] as const, errors);
      if (value) {
        next.knowsMajor = value === 'yes';
        // Only one branch's answers are kept.
        if (next.knowsMajor) {
          next.subjects = [];
          next.work = [];
          delete next.activities;
        } else next.fields = [];
      }
      break;
    }
    case 'majors':
      next.fields = picks(form, 'fields', FIELDS, { min: 1, max: MAX_PICKS.fields }, errors);
      break;
    case 'subjects':
      next.subjects = picks(
        form,
        'subjects',
        SUBJECTS,
        { min: 1, max: MAX_PICKS.subjects },
        errors,
      );
      break;
    case 'activities_1':
    case 'activities_2': {
      // Rebuild from the other page's replies so emptied rows disappear without a dynamic delete.
      const other = step === 'activities_1' ? 'activities_2' : 'activities_1';
      const updated: Partial<Record<Activity, Reply>> = {};
      for (const id of activitiesOn(other)) {
        const kept = next.activities?.[id];
        if (kept !== undefined) updated[id] = kept;
      }
      let picked = 0;
      for (const id of activitiesOn(step)) {
        const value = textOf(form, `a_${id}`);
        if (value === '') continue;
        if (!(REPLIES as readonly string[]).includes(value)) {
          errors['activities'] = 'match.error.choice';
        } else {
          updated[id] = value as Reply;
          picked += 1;
        }
      }
      if (!errors['activities'] && picked === 0) errors['activities'] = 'match.error.pickOne';
      if (!errors['activities']) {
        next.activities = updated;
        next.work = [];
      }
      break;
    }
    case 'countries': {
      const list = listOf(form, 'countries').map((c) => c.toUpperCase());
      if (list.includes('ANY')) next.countries = 'any';
      else if (list.length === 0) errors['countries'] = 'match.error.pickOne';
      else if (list.some((c) => !/^[A-Z]{2}$/.test(c))) errors['countries'] = 'match.error.choice';
      else if (list.length > MAX_PICKS.countries) errors['countries'] = 'match.error.tooMany';
      else next.countries = list;
      break;
    }
    case 'place':
      {
        const value = oneOf(form, 'place', PLACES, errors);
        if (value) next.place = value;
      }
      break;
    case 'language': {
      const list = picks(
        form,
        'languages',
        STUDY_LANGS,
        { min: 1, max: STUDY_LANGS.length },
        errors,
      );
      next.languages = list.includes('any') ? ['any'] : list;
      break;
    }
    case 'scores': {
      // With the switches on the form (has_ielts …), a score counts only when its switch is on.
      const toggles = form.has('toggles');
      const tests: Draft['tests'] = {};
      for (const name of TESTS) {
        const raw = textOf(form, name);
        if (raw === '' || (toggles && !isOn(form, `has_${name}`))) continue;
        const value = parseNumber(raw);
        if (value === undefined || !onStep(value, SCORE_RANGES[name]))
          errors[name] = 'match.error.score';
        else tests[name] = value;
      }
      next.tests = tests;
      const rawGrade = textOf(form, 'grade5');
      next.grade5 = null;
      if (rawGrade !== '') {
        const value = parseNumber(rawGrade);
        if (value === undefined || value < GRADE_RANGE[0] || value > GRADE_RANGE[1]) {
          errors['grade5'] = 'match.error.score';
        } else next.grade5 = Math.round(value * 100) / 100;
      }
      const level = textOf(form, 'englishLevel');
      next.englishLevel = null;
      if (level !== '' && !(ENGLISH_LEVELS as readonly string[]).includes(level)) {
        errors['englishLevel'] = 'match.error.choice';
      } else if (level !== '' && !('ielts' in tests || 'toefl' in tests || 'duolingo' in tests)) {
        next.englishLevel = level as EnglishLevel;
      }
      break;
    }
    case 'preyear':
      {
        const value = oneOf(form, 'preYear', PRE_YEAR, errors);
        if (value) next.preYear = value;
      }
      break;
    case 'budget': {
      const value = oneOf(
        form,
        'budget',
        [...BUDGET_STEPS.map(String), 'more', 'unsure'] as const,
        errors,
      );
      if (value !== undefined) {
        next.budgetUsd = value === 'more' || value === 'unsure' ? null : Number(value);
        if (value === 'more') next.budgetMore = true;
        else delete next.budgetMore;
      }
      break;
    }
    case 'scholarship':
      {
        const value = oneOf(form, 'scholarship', SCHOLARSHIP, errors);
        if (value) next.scholarship = value;
      }
      break;
    case 'priorities':
      next.priorities = picks(
        form,
        'priorities',
        PRIORITIES,
        { min: 0, max: MAX_PICKS.priorities },
        errors,
      );
      break;
  }
  return Object.keys(errors).length > 0 ? { errors } : { draft: next };
}
