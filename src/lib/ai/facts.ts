/**
 * Facts for an AI review: compact plain JSON built from our own data, in the
 * reader's language. Totals, chances, reasons, warnings and days left are
 * computed here (never by the model). Anything unknown is an explicit `null`.
 * Nothing that names the reader goes in: no name, email, user id or Telegram
 * id, and no free text the reader typed.
 */
import type { Lang } from '../../i18n/config.ts';
import { getTranslations } from '../../i18n/index.ts';
import type { UniversityPage, ProgramListItem } from '../db/catalog.ts';
import type { CityFactsView, PathOption, ProgramPage, ScholarshipSummary } from '../db/queries.ts';
import type { ProgramRequirements } from '../db/schema.ts';
import { ACTIVITIES, type MatchAnswers } from '../match/draft.ts';
import type { SuggestedMajor } from '../match/interests.ts';
import {
  rankPrograms,
  type MatchCandidate,
  type ScoredProgram,
  type Warning,
} from '../match/score.ts';
import { withMinimums } from '../requirements.ts';
import { daysLeft, taskLabel, type TrackerItemView, type TrackerTaskView } from '../tracker.ts';
import type { AiKind } from './prompts.ts';

/** How many programs a review looks at. */
export const TOP_PROGRAMS = 5;
const MAX_LISTED = 8;
const MAX_SCHOLARSHIPS = 3;

export type Facts = Record<string, unknown> & { kind: AiKind; lang: Lang };

/** The exact text that is sent to Gemini and hashed for the saved answer. */
export const factsJson = (facts: Facts): string => JSON.stringify(facts);

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

export function answersFacts(a: MatchAnswers) {
  const en = getTranslations('en');
  const activityTexts = (reply: 'yes' | 'no') =>
    ACTIVITIES.filter((id) => a.activities?.[id] === reply).map((id) => en(`match.activity.${id}`));
  return {
    role: a.role,
    start: a.start,
    knows_major: a.knowsMajor,
    fields: a.fields,
    subjects: a.subjects,
    work: a.work,
    would_enjoy: activityTexts('yes'),
    would_not_enjoy: activityTexts('no'),
    countries: a.countries,
    place: a.place,
    study_languages: a.languages,
    tests: {
      ielts: a.tests.ielts ?? null,
      toefl: a.tests.toefl ?? null,
      duolingo: a.tests.duolingo ?? null,
      sat: a.tests.sat ?? null,
    },
    english_level: a.englishLevel,
    grade_5: a.grade5,
    pre_year: a.preYear,
    budget_usd: a.budgetUsd,
    scholarship: a.scholarship,
    priorities: a.priorities,
  };
}

const warningFacts = (w: Warning) =>
  w.code === 'deadline_soon' ? { code: w.code, days: w.days } : { code: w.code };

/** One ranked program, with the chance, reasons and warnings our scoring gave it. */
export function scoredFacts(s: ScoredProgram) {
  const p = s.candidate.program;
  return {
    program: p.name.text,
    level: p.level,
    field: p.field,
    provider: p.provider.name.text,
    city: p.provider.city,
    country: p.provider.countryName.text,
    ministry_status: p.provider.ministryStatus,
    study_language: p.languageOfStudy,
    chance: s.chance,
    reasons: s.reasons,
    warnings: s.warnings.map(warningFacts),
    tuition_per_year_usd: p.tuitionPerYearUsd,
    first_year_cost_confirmed_part_usd: s.candidate.firstYearUsd,
    path: s.path.kind === 'direct' ? 'direct' : s.path.level,
    total_years: s.path.totalYears,
    application_deadline: p.applicationDeadline,
    last_checked: p.lastChecked,
  };
}

export function requirementsFacts(requirements: ProgramRequirements) {
  const r = withMinimums(requirements);
  return {
    ielts_min: r.ieltsMin,
    toefl_min: r.toeflMin,
    duolingo_min: r.duolingoMin,
    sat_min: r.satMin,
    grade_min_5: r.gradeMin5,
    other_tests: r.otherTests.map((t) => ({ name: t.name, min: t.min })),
    documents: r.documents,
  };
}

export function cityFacts(city: CityFactsView | null) {
  return {
    size: city?.size?.value ?? null,
    climate: city?.climate?.value ?? null,
    safety: city?.safety?.value ?? null,
    student_life: city?.studentLife?.value ?? null,
    turkmen_students: city?.turkmenStudents?.value ?? null,
  };
}

function pathFacts(path: PathOption) {
  return path.kind === 'direct'
    ? { kind: 'direct', direct_entry: path.directEntry, total_years: path.totalYears }
    : {
        kind: 'pathway',
        pre_year: path.preYear.name.text,
        pre_year_level: path.preYear.level,
        pre_year_years: path.preYear.durationYears,
        entry_guaranteed: path.entryGuaranteed,
        total_years: path.totalYears,
      };
}

const scholarshipFacts = (s: ScholarshipSummary) => ({
  name: s.name.text,
  coverage: s.coverage,
  covers_pre_year: s.coversPreYear,
  deadline: s.deadline,
  rolling: s.rolling,
  open: s.open,
  open_to_turkmen: s.openToTurkmen,
});

// ---------------------------------------------------------------------------
// Kinds
// ---------------------------------------------------------------------------

/** Find my match review: the answers and the top five ranked programs. */
export function matchReviewFacts(input: {
  lang: Lang;
  dataVersion: number;
  answers: MatchAnswers;
  ranked: ScoredProgram[];
}): Facts {
  return {
    kind: 'match_review',
    lang: input.lang,
    data_version: input.dataVersion,
    answers: answersFacts(input.answers),
    matches_total: input.ranked.length,
    top: input.ranked.slice(0, TOP_PROGRAMS).map(scoredFacts),
  };
}

/**
 * "Does this fit me?": the record's programs go through the same scoring as
 * Find my match, so chance, reasons, warnings and exclusions are ours.
 */
export function recordFitFacts(input: {
  lang: Lang;
  today: string;
  dataVersion: number;
  answers: MatchAnswers;
  candidates: MatchCandidate[];
  majors: SuggestedMajor[];
  subject: { type: 'program' | 'university'; name: string };
}): Facts {
  const { ranked, dropped } = rankPrograms(input.candidates, input.answers, {
    today: input.today,
    majors: input.majors,
  });
  return {
    kind: 'record_fit',
    lang: input.lang,
    data_version: input.dataVersion,
    subject: { type: input.subject.type, name: input.subject.name },
    answers: answersFacts(input.answers),
    fit: ranked.slice(0, TOP_PROGRAMS).map(scoredFacts),
    not_matching: Object.fromEntries(Object.entries(dropped).filter(([, n]) => n > 0)),
  };
}

function listedProgram(p: ProgramListItem) {
  return {
    program: p.name.text,
    level: p.level,
    field: p.field,
    study_language: p.languageOfStudy,
    duration_years: p.durationYears,
    tuition_per_year_usd: p.tuitionPerYearUsd,
    total_years: p.shortestTotalYears,
    application_deadline: p.applicationDeadline,
    ielts_min: withMinimums(p.requirements).ieltsMin,
  };
}

/** The plain summary of a program or a university, the same for every reader. */
export function recordSummaryFacts(
  input:
    | {
        type: 'program';
        lang: Lang;
        dataVersion: number;
        page: ProgramPage;
        city: CityFactsView | null;
      }
    | { type: 'university'; lang: Lang; dataVersion: number; page: UniversityPage },
): Facts {
  const base = {
    kind: 'record_summary' as const,
    lang: input.lang,
    data_version: input.dataVersion,
  };
  if (input.type === 'program') {
    const p = input.page.program;
    return {
      ...base,
      type: 'program',
      program: p.name.text,
      level: p.level,
      field: p.field,
      study_language: p.languageOfStudy,
      duration_years: p.durationYears,
      tuition_per_year_usd: p.tuitionPerYearUsd,
      // Only when the university quotes another currency. A null here once read to the model
      // as "the official tuition is not confirmed", next to a confirmed USD tuition.
      ...(p.tuitionAmount === null || p.tuitionCurrency === 'USD'
        ? {}
        : { tuition_in_local_currency: { amount: p.tuitionAmount, currency: p.tuitionCurrency } }),
      pre_year_required: p.preYearRequired,
      direct_entry: p.directEntry,
      paths: input.page.paths.map(pathFacts),
      requirements: requirementsFacts(p.requirements),
      application_deadline: p.applicationDeadline,
      intake_months: p.intakes,
      provider: p.provider.name.text,
      city: p.provider.city,
      country: p.provider.countryName.text,
      ministry_status: p.provider.ministryStatus,
      city_facts: cityFacts(input.city),
      scholarships: input.page.scholarships.slice(0, MAX_SCHOLARSHIPS).map(scholarshipFacts),
      last_checked: p.lastChecked,
    };
  }
  const { university: u, summary, competitiveness } = input.page;
  return {
    ...base,
    type: 'university',
    university: u.name.text,
    city: u.city,
    country: u.countryName.text,
    university_type: u.type,
    ministry_status: u.ministryStatus,
    ministry_basis: u.ministryBasis,
    rankings: u.rankings,
    admission_level: competitiveness
      ? { level: competitiveness.level, basis: competitiveness.basis }
      : null,
    city_facts: cityFacts(input.page.city),
    tuition_min_usd: summary.tuitionMinUsd,
    tuition_max_usd: summary.tuitionMaxUsd,
    next_deadline: summary.nextDeadline,
    lowest_ielts_min: summary.ieltsMin,
    open_scholarships: summary.openScholarships,
    bachelors_count: input.page.bachelors.length,
    bachelors: input.page.bachelors.slice(0, MAX_LISTED).map(listedProgram),
    pre_years_count: input.page.preYears.length,
    pre_years: input.page.preYears.slice(0, MAX_LISTED).map(listedProgram),
    last_checked: u.lastChecked,
  };
}

/**
 * "What should I do next?" for one tracked item. Tasks the student typed
 * themselves are free text, so only the ready-made tasks are included, and
 * the student's notes never are.
 */
export function trackerNextFacts(input: {
  lang: Lang;
  today: string;
  item: TrackerItemView;
  tasks: TrackerTaskView[];
}): Facts {
  const { item, lang } = input;
  const t = getTranslations(lang);
  const ready = input.tasks.filter((task) => task.code !== null);
  const label = (task: TrackerTaskView) => taskLabel(t, lang, task);
  return {
    kind: 'tracker_next',
    lang,
    today: input.today,
    type: item.type,
    name: item.name.text,
    provider: item.provider?.text ?? null,
    stage: item.stage,
    deadline: item.deadline,
    deadline_is_own: item.deadlineOverridden,
    rolling: item.rolling,
    days_left: daysLeft(item, input.today),
    total_years: item.totalYears,
    steps: item.steps.map((s) => ({
      level: s.level,
      name: s.name.text,
      years: s.years,
      deadline: s.deadline,
    })),
    open_tasks: ready.filter((task) => !task.done).map(label),
    done_tasks: ready.filter((task) => task.done).map(label),
  };
}
