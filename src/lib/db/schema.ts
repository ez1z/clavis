/**
 * Drizzle schema for D1. Every table in SPEC.md "Data model" is here.
 * Migrations are generated from this file: `pnpm db:generate`.
 *
 * Conventions
 * - Dates without a time (last_checked, deadlines) are ISO `YYYY-MM-DD` text, so they sort and index.
 * - Moments (created_at, expires_at) are integer milliseconds (`timestamp_ms`).
 * - Enum-like columns are text with a CHECK built from the lists in values.ts.
 * - Every public record has last_checked, source_url and published; only published rows are shown.
 * - User data cascades from `user`, so deleting an account removes all its rows.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { Draft } from '../match/answers.ts';
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';
import {
  BADGE_TYPES,
  CITY_SIZES,
  CLIMATES,
  COMPETITIVENESS,
  COVERAGES,
  ENTITY_TYPES,
  FIELDS,
  MINISTRY_STATUSES,
  MISTAKE_STATUSES,
  POST_STATUSES,
  PROGRAM_LEVELS,
  PROVIDER_TYPES,
  REMINDER_CHANNELS,
  REMINDER_DAYS,
  REPORT_TARGETS,
  REQUEST_FIELDS,
  REQUEST_KINDS,
  REQUEST_STATUSES,
  REQUEST_TARGETS,
  REQUEST_VISIBILITIES,
  SAFETY_LEVELS,
  SAVED_ITEM_TYPES,
  SHARE_SCOPES,
  STUDENT_LIFE,
  TRACKER_STAGES,
  TEST_CODES,
  TEST_MODES,
  TEST_REMINDER_DAYS,
  TRI_STATES,
  TURKMEN_PRESENCE,
  UNIVERSITY_TYPES,
  USER_ROLES,
  type Cover,
  type DocumentCode,
} from './values.ts';

/** `column IN ('a', 'b')` for a CHECK constraint. Values come from values.ts, never from input. */
function oneOf(column: AnySQLiteColumn, values: readonly (string | number)[]): SQL {
  const list = values.map((v) => (typeof v === 'number' ? String(v) : `'${v}'`)).join(', ');
  return sql`${column} in (${sql.raw(list)})`;
}

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`);

/** last_checked, source_url, published: carried by every public record. */
const publicRecord = () => ({
  lastChecked: text('last_checked').notNull(),
  sourceUrl: text('source_url'),
  published: integer('published', { mode: 'boolean' }).notNull().default(false),
});

/** A record may only be published with a source_url. */
const publishNeedsSource = (
  table: string,
  t: { published: AnySQLiteColumn; sourceUrl: AnySQLiteColumn },
) => check(`${table}_published_source`, sql`${t.published} = 0 or ${t.sourceUrl} is not null`);

/**
 * How hard admission is (Find my match), set by an admin from a source: the
 * level, a short basis ("Acceptance rate 9%"), source and date. All four or
 * none; the admin form and the importer enforce it (no CHECK here, so adding
 * the columns didn't rebuild the tables).
 */
const competitivenessColumns = () => ({
  competitiveness: text('competitiveness', { enum: COMPETITIVENESS }),
  competitivenessBasis: text('competitiveness_basis'),
  competitivenessSourceUrl: text('competitiveness_source_url'),
  competitivenessLastChecked: text('competitiveness_last_checked'),
});

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------

export const countries = sqliteTable(
  'countries',
  {
    /** ISO 3166-1 alpha-2, upper case. Names come from `translations`. */
    code: text('code').primaryKey(),
    /** Lower is more popular; null = not in the popular list. */
    popularRank: integer('popular_rank'),
    /**
     * Government visa and study permit fees for a student's first year, in
     * `visaFeeCurrency` (ISO 4217). Null = not confirmed. `visaFeeNote` (English;
     * tk and ru in `translations`) says what the amount covers and leaves out.
     */
    visaFeeAmount: integer('visa_fee_amount'),
    visaFeeCurrency: text('visa_fee_currency'),
    visaFeeNote: text('visa_fee_note'),
    visaFeeLastChecked: text('visa_fee_last_checked'),
    visaFeeSourceUrl: text('visa_fee_source_url'),
  },
  // Covers the Home tiles and the country filter list, so neither reads the table.
  (t) => [index('countries_popular_idx').on(t.popularRank, t.code)],
);

export const universities = sqliteTable(
  'universities',
  {
    id: integer('id').primaryKey(),
    slug: text('slug').notNull(),
    /** English name; other languages come from `translations`. */
    name: text('name').notNull(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    city: text('city').notNull(),
    type: text('type', { enum: UNIVERSITY_TYPES }),
    website: text('website'),
    /** R2 keys (`logos/…webp`, 128 px; `photos/…webp`, up to 1200 px), uploaded in /admin. */
    logoKey: text('logo_key'),
    photoKey: text('photo_key'),
    ministryStatus: text('ministry_status', { enum: MINISTRY_STATUSES })
      .notNull()
      .default('unchecked'),
    /** Which ranking and position qualify it, e.g. "QS World University Rankings 2027: 450". */
    ministryBasis: text('ministry_basis'),
    rankingQs: integer('ranking_qs'),
    rankingThe: integer('ranking_the'),
    rankingArwu: integer('ranking_arwu'),
    rankingMoscow: integer('ranking_moscow'),
    /**
     * Living costs for an international student, as the university publishes
     * them: whole units of `livingCostCurrency` a month, a range when it gives
     * one (max null otherwise). Null min = the university gives no figure, so
     * the city's estimate (`city_costs`) is used.
     */
    livingCostMonthMin: integer('living_cost_month_min'),
    livingCostMonthMax: integer('living_cost_month_max'),
    livingCostCurrency: text('living_cost_currency'),
    livingCostLastChecked: text('living_cost_last_checked'),
    livingCostSourceUrl: text('living_cost_source_url'),
    ...competitivenessColumns(),
    ...publicRecord(),
  },
  (t) => [
    uniqueIndex('universities_slug_unique').on(t.slug),
    index('universities_country_ministry_idx').on(t.countryCode, t.ministryStatus),
    index('universities_published_ministry_idx').on(t.published, t.ministryStatus),
    check('universities_ministry_status', oneOf(t.ministryStatus, MINISTRY_STATUSES)),
    check('universities_type', sql`${t.type} is null or ${oneOf(t.type, UNIVERSITY_TYPES)}`),
    publishNeedsSource('universities', t),
  ],
);

/**
 * Monthly living costs for an international student in a city, from a
 * well-known source, used where the university gives no figure of its own.
 * Shown as an estimate. A city without a row shows "Not confirmed".
 */
export const cityCosts = sqliteTable(
  'city_costs',
  {
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    /** Spelled as in `universities.city` / `pathway_colleges.city`. */
    city: text('city').notNull(),
    livingCostMonthMin: integer('living_cost_month_min').notNull(),
    livingCostMonthMax: integer('living_cost_month_max'),
    currency: text('currency').notNull(),
    lastChecked: text('last_checked').notNull(),
    sourceUrl: text('source_url').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.countryCode, t.city] }),
    check(
      'city_costs_amounts',
      sql`${t.livingCostMonthMin} >= 0 and (${t.livingCostMonthMax} is null or ${t.livingCostMonthMax} >= ${t.livingCostMonthMin})`,
    ),
    check('city_costs_currency', sql`length(${t.currency}) = 3`),
  ],
);

/** A city fact's three columns: the value, its source and when it was checked. */
const cityFact = <const T extends readonly [string, ...string[]]>(name: string, values: T) => ({
  value: text(name, { enum: values }),
  sourceUrl: text(`${name}_source_url`),
  lastChecked: text(`${name}_last_checked`),
});

const SIZE = cityFact('size', CITY_SIZES);
const CLIMATE = cityFact('climate', CLIMATES);
const SAFETY = cityFact('safety', SAFETY_LEVELS);
const STUDENT_LIFE_COL = cityFact('student_life', STUDENT_LIFE);
const TURKMEN = cityFact('turkmen_students', TURKMEN_PRESENCE);

/**
 * What a city is like (Find my match, the university page): size, climate,
 * safety, student life and how many Turkmen students live there. Each fact is
 * optional and comes with its own source and date; a city without a row, or
 * a fact left empty, shows "Not confirmed". Separate from `city_costs` so a
 * city can have facts without a confirmed living cost.
 */
export const cityFacts = sqliteTable(
  'city_facts',
  {
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    /** Spelled as in `universities.city` / `pathway_colleges.city`. */
    city: text('city').notNull(),
    size: SIZE.value,
    sizeSourceUrl: SIZE.sourceUrl,
    sizeLastChecked: SIZE.lastChecked,
    climate: CLIMATE.value,
    climateSourceUrl: CLIMATE.sourceUrl,
    climateLastChecked: CLIMATE.lastChecked,
    safety: SAFETY.value,
    safetySourceUrl: SAFETY.sourceUrl,
    safetyLastChecked: SAFETY.lastChecked,
    studentLife: STUDENT_LIFE_COL.value,
    studentLifeSourceUrl: STUDENT_LIFE_COL.sourceUrl,
    studentLifeLastChecked: STUDENT_LIFE_COL.lastChecked,
    turkmenStudents: TURKMEN.value,
    turkmenStudentsSourceUrl: TURKMEN.sourceUrl,
    turkmenStudentsLastChecked: TURKMEN.lastChecked,
  },
  (t) => [
    primaryKey({ columns: [t.countryCode, t.city] }),
    ...(
      [
        ['size', t.size, t.sizeSourceUrl, t.sizeLastChecked, CITY_SIZES],
        ['climate', t.climate, t.climateSourceUrl, t.climateLastChecked, CLIMATES],
        ['safety', t.safety, t.safetySourceUrl, t.safetyLastChecked, SAFETY_LEVELS],
        [
          'student_life',
          t.studentLife,
          t.studentLifeSourceUrl,
          t.studentLifeLastChecked,
          STUDENT_LIFE,
        ],
        [
          'turkmen_students',
          t.turkmenStudents,
          t.turkmenStudentsSourceUrl,
          t.turkmenStudentsLastChecked,
          TURKMEN_PRESENCE,
        ],
      ] as const
    ).map(([name, value, source, checked, values]) =>
      check(
        `city_facts_${name}`,
        sql`(${value} is null and ${source} is null and ${checked} is null) or (${oneOf(value, values)} and ${source} is not null and ${checked} is not null)`,
      ),
    ),
  ],
);

/**
 * "Get your documents ready": the steps a Turkmen school leaver takes to get
 * the school certificate translated, legalized and recognized for one country,
 * in order. Text columns are English; tk and ru are in `translations`
 * (entity `country`, id = code, field `doc_step_<position>_<title|detail|place|time>`).
 * A null `place` or `time` is shown as "Not confirmed".
 */
export const documentSteps = sqliteTable(
  'document_steps',
  {
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    /** 1, 2, 3… in the order the student does them. */
    position: integer('position').notNull(),
    title: text('title').notNull(),
    detail: text('detail').notNull(),
    /** Where to do it, e.g. the office and its address. */
    place: text('place'),
    /** How long it takes, as the source says. */
    time: text('time'),
    lastChecked: text('last_checked').notNull(),
    sourceUrl: text('source_url').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.countryCode, t.position] }),
    check('document_steps_position', sql`${t.position} >= 1`),
  ],
);

/**
 * Where a student in Turkmenistan can sit an admission test: a centre in
 * Ashgabat, the test online at home, or the nearest place abroad. Proper names
 * are kept as written; the note has a column per language (no `translations`
 * entity, so its CHECK stays as it is). Null fee or results time = "Not confirmed".
 */
export const testCentres = sqliteTable(
  'test_centres',
  {
    id: integer('id').primaryKey(),
    test: text('test', { enum: TEST_CODES }).notNull(),
    mode: text('mode', { enum: TEST_MODES }).notNull(),
    /** The centre or provider, as it calls itself. */
    name: text('name').notNull(),
    /**
     * In-person only: the place as shown, city and country, e.g. "Bukhara,
     * Uzbekistan", with Turkmen and Russian spellings (English is used when empty).
     */
    place: text('place'),
    placeTk: text('place_tk'),
    placeRu: text('place_ru'),
    /** ISO 3166 alpha-2, e.g. 'TM'; null for an online test open from anywhere. */
    countryCode: text('country_code'),
    /** In `fee_currency`; `fee_from` = the source gives it as a starting price. */
    feeAmount: integer('fee_amount'),
    feeCurrency: text('fee_currency'),
    feeFrom: integer('fee_from', { mode: 'boolean' }).notNull().default(false),
    /** Days from the test to results, as the source says (min = max for one figure). */
    resultsDaysMin: integer('results_days_min'),
    resultsDaysMax: integer('results_days_max'),
    noteEn: text('note_en'),
    noteTk: text('note_tk'),
    noteRu: text('note_ru'),
    ...publicRecord(),
  },
  (t) => [
    index('test_centres_test_idx').on(t.test, t.published),
    check('test_centres_test', oneOf(t.test, TEST_CODES)),
    check('test_centres_mode', oneOf(t.mode, TEST_MODES)),
    check(
      'test_centres_fee',
      sql`(${t.feeAmount} is null and ${t.feeCurrency} is null) or (${t.feeAmount} >= 0 and length(${t.feeCurrency}) = 3)`,
    ),
    check(
      'test_centres_results',
      sql`${t.resultsDaysMin} is null or (${t.resultsDaysMin} >= 0 and (${t.resultsDaysMax} is null or ${t.resultsDaysMax} >= ${t.resultsDaysMin}))`,
    ),
    check('test_centres_place', sql`${t.mode} = 'online' or ${t.place} is not null`),
    publishNeedsSource('test_centres', t),
  ],
);

/** A sitting at a test centre. Null `registration_closes` / `results_date` = not confirmed. */
export const testDates = sqliteTable(
  'test_dates',
  {
    id: integer('id').primaryKey(),
    centreId: integer('centre_id')
      .notNull()
      .references(() => testCentres.id, { onDelete: 'cascade' }),
    testDate: text('test_date').notNull(),
    registrationCloses: text('registration_closes'),
    resultsDate: text('results_date'),
  },
  (t) => [
    uniqueIndex('test_dates_centre_date_unique').on(t.centreId, t.testDate),
    // The daily reminder run reads sittings whose registration closes soon.
    index('test_dates_closes_idx').on(t.registrationCloses),
    check(
      'test_dates_order',
      sql`(${t.registrationCloses} is null or ${t.registrationCloses} <= ${t.testDate}) and (${t.resultsDate} is null or ${t.resultsDate} >= ${t.testDate})`,
    ),
  ],
);

export const pathwayColleges = sqliteTable(
  'pathway_colleges',
  {
    id: integer('id').primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    city: text('city').notNull(),
    website: text('website'),
    ...publicRecord(),
  },
  (t) => [
    uniqueIndex('pathway_colleges_slug_unique').on(t.slug),
    index('pathway_colleges_country_idx').on(t.countryCode),
    // Sitemap: published colleges.
    index('pathway_colleges_published_idx').on(t.published),
    publishNeedsSource('pathway_colleges', t),
  ],
);

/** `programs.requirements`. Tracker tasks are pre-filled from it. */
export interface ProgramRequirements {
  /** Minimum IELTS overall band; null = no IELTS requirement or not confirmed. */
  ieltsMin: number | null;
  /**
   * TOEFL iBT, Duolingo English Test and SAT minimums, and the school grade
   * average out of 5. Null = none or not confirmed. Rows saved before
   * migration 0014 may lack the keys: read them with `withMinimums()`.
   */
  toeflMin: number | null;
  duolingoMin: number | null;
  satMin: number | null;
  gradeMin5: number | null;
  /** Other tests, e.g. { name: 'GMAT', min: '600' }. */
  otherTests: { name: string; min: string | null }[];
  documents: DocumentCode[];
}

export const programs = sqliteTable(
  'programs',
  {
    id: integer('id').primaryKey(),
    slug: text('slug').notNull(),
    providerType: text('provider_type', { enum: PROVIDER_TYPES }).notNull(),
    universityId: integer('university_id').references(() => universities.id),
    collegeId: integer('college_id').references(() => pathwayColleges.id),
    level: text('level', { enum: PROGRAM_LEVELS }).notNull(),
    name: text('name').notNull(),
    /** Field of study; null for language years. */
    field: text('field', { enum: FIELDS }),
    /** ISO 639-1 code of the teaching language, e.g. 'en'. */
    languageOfStudy: text('language_of_study').notNull(),
    durationYears: real('duration_years').notNull(),
    /**
     * Null = "Cost not confirmed". Never an estimate. When the program has an
     * official amount in another currency, this is that amount converted at the
     * rate in `currency_rates` (kept in step when the rate changes), so search,
     * sort and the $12,000 flag keep working in one currency.
     */
    tuitionPerYearUsd: integer('tuition_per_year_usd'),
    /**
     * Yearly tuition as the university states it, in `tuition_currency`.
     * Both null when only a USD amount is known. Set together or not at all
     * (checked on save; not a CHECK, so adding it doesn't rebuild the table).
     */
    tuitionAmount: integer('tuition_amount'),
    /** ISO 4217 code of the official tuition currency, e.g. 'MYR', 'TRY', 'USD'. */
    tuitionCurrency: text('tuition_currency'),
    /** Start months, 1–12, e.g. [9, 2]. */
    intakes: text('intakes', { mode: 'json' })
      .$type<number[]>()
      .notNull()
      .default(sql`'[]'`),
    requirements: text('requirements', { mode: 'json' })
      .$type<ProgramRequirements>()
      .notNull()
      .default(sql`'{"ieltsMin":null,"otherTests":[],"documents":[]}'`),
    applicationDeadline: text('application_deadline'),
    /**
     * Bachelor's only: does a Turkmen school-leaver need a pre-year first?
     * yes = no direct entry; no = direct entry; unknown = not confirmed. Null for pre-year programs.
     */
    preYearRequired: text('pre_year_required', { enum: TRI_STATES }),
    /** Overrides the university's level (a selective program at an open university). */
    ...competitivenessColumns(),
    ...publicRecord(),
  },
  (t) => [
    uniqueIndex('programs_slug_unique').on(t.slug),
    index('programs_level_university_idx').on(t.level, t.universityId),
    index('programs_field_idx').on(t.field),
    index('programs_published_level_idx').on(t.published, t.level),
    index('programs_university_idx').on(t.universityId),
    index('programs_college_idx').on(t.collegeId),
    check('programs_level', oneOf(t.level, PROGRAM_LEVELS)),
    check('programs_field', sql`${t.field} is null or ${oneOf(t.field, FIELDS)}`),
    check(
      'programs_provider',
      sql`(${t.providerType} = 'university' and ${t.universityId} is not null and ${t.collegeId} is null)
        or (${t.providerType} = 'college' and ${t.collegeId} is not null and ${t.universityId} is null)`,
    ),
    check(
      'programs_pre_year_required',
      sql`(${t.level} = 'bachelor' and ${t.preYearRequired} is not null and ${oneOf(t.preYearRequired, TRI_STATES)})
        or (${t.level} <> 'bachelor' and ${t.preYearRequired} is null)`,
    ),
    check('programs_duration', sql`${t.durationYears} > 0`),
    check('programs_tuition', sql`${t.tuitionPerYearUsd} is null or ${t.tuitionPerYearUsd} >= 0`),
    publishNeedsSource('programs', t),
  ],
);

/**
 * A foundation or language program leading to a bachelor's.
 * The level rules (from = pre-year, to = bachelor's) are enforced by triggers in
 * migrations/0001_pathway_rules.sql, because a CHECK can't look at another row.
 */
export const pathways = sqliteTable(
  'pathways',
  {
    id: integer('id').primaryKey(),
    fromProgramId: integer('from_program_id')
      .notNull()
      .references(() => programs.id, { onDelete: 'cascade' }),
    toProgramId: integer('to_program_id')
      .notNull()
      .references(() => programs.id, { onDelete: 'cascade' }),
    entryGuaranteed: integer('entry_guaranteed', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    uniqueIndex('pathways_from_to_unique').on(t.fromProgramId, t.toProgramId),
    index('pathways_to_idx').on(t.toProgramId),
  ],
);

export const scholarships = sqliteTable(
  'scholarships',
  {
    id: integer('id').primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    provider: text('provider').notNull(),
    countryCode: text('country_code')
      .notNull()
      .references(() => countries.code),
    coverage: text('coverage', { enum: COVERAGES }).notNull(),
    covers: text('covers', { mode: 'json' })
      .$type<Cover[]>()
      .notNull()
      .default(sql`'[]'`),
    coversPreYear: text('covers_pre_year', { enum: TRI_STATES }).notNull().default('unknown'),
    /** Free text such as "Full tuition + 500 USD a month"; null = amount not confirmed. */
    amountText: text('amount_text'),
    /** Null = no fixed deadline (see `rolling`) or not confirmed. */
    deadline: text('deadline'),
    rolling: integer('rolling', { mode: 'boolean' }).notNull().default(false),
    openToTurkmen: text('open_to_turkmen', { enum: TRI_STATES }).notNull().default('unknown'),
    /** Checklist items in English; translations hold the same list as JSON. */
    eligibility: text('eligibility', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    howToApply: text('how_to_apply'),
    ...publicRecord(),
  },
  (t) => [
    uniqueIndex('scholarships_slug_unique').on(t.slug),
    index('scholarships_deadline_idx').on(t.deadline),
    index('scholarships_published_deadline_idx').on(t.published, t.deadline),
    index('scholarships_country_idx').on(t.countryCode),
    check('scholarships_coverage', oneOf(t.coverage, COVERAGES)),
    check('scholarships_covers_pre_year', oneOf(t.coversPreYear, TRI_STATES)),
    check('scholarships_open_to_turkmen', oneOf(t.openToTurkmen, TRI_STATES)),
    publishNeedsSource('scholarships', t),
  ],
);

export const scholarshipPrograms = sqliteTable(
  'scholarship_programs',
  {
    scholarshipId: integer('scholarship_id')
      .notNull()
      .references(() => scholarships.id, { onDelete: 'cascade' }),
    programId: integer('program_id')
      .notNull()
      .references(() => programs.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.scholarshipId, t.programId] }),
    index('scholarship_programs_program_idx').on(t.programId),
  ],
);

/** A scholarship valid for every bachelor's program at a university. */
export const scholarshipUniversities = sqliteTable(
  'scholarship_universities',
  {
    scholarshipId: integer('scholarship_id')
      .notNull()
      .references(() => scholarships.id, { onDelete: 'cascade' }),
    universityId: integer('university_id')
      .notNull()
      .references(() => universities.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.scholarshipId, t.universityId] }),
    index('scholarship_universities_university_idx').on(t.universityId),
  ],
);

/**
 * Turkmen, Russian and English text for names and long fields.
 * `entity_id` is text so it can hold both numeric ids and country codes.
 */
export const translations = sqliteTable(
  'translations',
  {
    entityType: text('entity_type', { enum: ENTITY_TYPES }).notNull(),
    entityId: text('entity_id').notNull(),
    lang: text('lang', { enum: ['tk', 'ru', 'en'] }).notNull(),
    field: text('field').notNull(),
    text: text('text').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.entityType, t.entityId, t.lang, t.field] }),
    check('translations_entity_type', oneOf(t.entityType, ENTITY_TYPES)),
    check('translations_lang', oneOf(t.lang, ['tk', 'ru', 'en'])),
  ],
);

// ---------------------------------------------------------------------------
// Better Auth core tables (user, session, account, verification).
// Field names follow Better Auth's core schema; checked again against its CLI in M3.
// ---------------------------------------------------------------------------

export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  /** student (default) or admin. Admin is set by hand in the database. */
  role: text('role', { enum: USER_ROLES }).notNull().default('student'),
  createdAt: createdAt(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const session = sqliteTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (t) => [index('session_user_idx').on(t.userId)],
);

export const account = sqliteTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
    refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    index('account_user_idx').on(t.userId),
    // The bot finds a student by their Telegram id (provider 'telegram').
    index('account_provider_account_idx').on(t.providerId, t.accountId),
  ],
);

export const verification = sqliteTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [index('verification_identifier_idx').on(t.identifier)],
);

/**
 * Telegram Login Widget data already used, so it cannot be replayed. Holds no
 * user id; rows are removed by the 23:00 cron once expired.
 */
export const usedSignIns = sqliteTable(
  'used_sign_ins',
  {
    key: text('key').primaryKey(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('used_sign_ins_expires_idx').on(t.expiresAt)],
);

// ---------------------------------------------------------------------------
// Accounts and tracker
// ---------------------------------------------------------------------------

/** Answers to the old four quick questions (before Find my match). */
export interface QuizAnswersV1 {
  countries: string[];
  field: string | null;
  budgetPerYearUsd: number | null;
  englishTest: { name: string; score: string } | null;
}

/** What `profiles.quiz` may hold: old v1 answers, or Find my match answers. */
export type StoredQuiz = QuizAnswersV1 | Draft;

export const profiles = sqliteTable(
  'profiles',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** Optional nickname. No real name, age or phone number is ever stored. */
    displayName: text('display_name'),
    preferredLang: text('preferred_lang', { enum: ['tk', 'ru', 'en'] })
      .notNull()
      .default('tk'),
    quiz: text('quiz', { mode: 'json' }).$type<StoredQuiz>(),
    reminderChannel: text('reminder_channel', { enum: REMINDER_CHANNELS })
      .notNull()
      .default('none'),
    /** Opt-in: a Telegram bot message when someone answers my question or my answer helped. */
    notifyReplies: integer('notify_replies', { mode: 'boolean' }).notNull().default(false),
    /** Opt-in: a daily Telegram digest of changes to what I saved or track. */
    notifyChanges: integer('notify_changes', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    check('profiles_preferred_lang', oneOf(t.preferredLang, ['tk', 'ru', 'en'])),
    check('profiles_reminder_channel', oneOf(t.reminderChannel, REMINDER_CHANNELS)),
  ],
);

export const savedItems = sqliteTable(
  'saved_items',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    itemType: text('item_type', { enum: SAVED_ITEM_TYPES }).notNull(),
    itemId: integer('item_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // The primary key starts with user_id, so it is also the saved_items(user_id) index.
    primaryKey({ columns: [t.userId, t.itemType, t.itemId] }),
    check('saved_items_item_type', oneOf(t.itemType, SAVED_ITEM_TYPES)),
  ],
);

/** One application. A pathway is one item with two steps (pre-year, then bachelor's). */
export const trackerItems = sqliteTable(
  'tracker_items',
  {
    id: integer('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    programId: integer('program_id').references(() => programs.id),
    pathwayId: integer('pathway_id').references(() => pathways.id),
    scholarshipId: integer('scholarship_id').references(() => scholarships.id),
    stage: text('stage', { enum: TRACKER_STAGES }).notNull().default('planning'),
    notes: text('notes'),
    /** Overrides the program's or scholarship's deadline for this item. */
    deadlineOverride: text('deadline_override'),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [
    index('tracker_items_user_idx').on(t.userId),
    // One item per record per student, even if "Track this" is tapped twice at once.
    // (SQLite lets many rows share a NULL, so each index only bites on its own kind.)
    uniqueIndex('tracker_items_user_program_unique').on(t.userId, t.programId),
    uniqueIndex('tracker_items_user_pathway_unique').on(t.userId, t.pathwayId),
    uniqueIndex('tracker_items_user_scholarship_unique').on(t.userId, t.scholarshipId),
    // The daily reminder run reads only items still before submission.
    index('tracker_items_stage_idx').on(t.stage),
    check('tracker_items_stage', oneOf(t.stage, TRACKER_STAGES)),
    check(
      'tracker_items_target',
      sql`${t.programId} is not null or ${t.pathwayId} is not null or ${t.scholarshipId} is not null`,
    ),
  ],
);

export const trackerTasks = sqliteTable(
  'tracker_tasks',
  {
    id: integer('id').primaryKey(),
    itemId: integer('item_id')
      .notNull()
      .references(() => trackerItems.id, { onDelete: 'cascade' }),
    /** The student's own words, or English for a pre-filled task (see `code`). */
    title: text('title').notNull(),
    /**
     * Pre-filled tasks carry a code (e.g. `doc:passport`, `ielts:6.5`), so they show
     * in the reader's language; null for tasks the student added.
     */
    code: text('code'),
    done: integer('done', { mode: 'boolean' }).notNull().default(false),
    dueDate: text('due_date'),
    sort: integer('sort').notNull().default(0),
  },
  (t) => [index('tracker_tasks_item_idx').on(t.itemId, t.sort)],
);

/**
 * A student's own application essay, private to them (never on a share page).
 * It can belong to one tracked application; stopping tracking keeps the essay.
 */
export const essays = sqliteTable(
  'essays',
  {
    id: integer('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    trackerItemId: integer('tracker_item_id').references(() => trackerItems.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    /** The question or topic the university set, in the student's words. */
    prompt: text('prompt'),
    body: text('body').notNull().default(''),
    wordLimit: integer('word_limit'),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [
    index('essays_user_idx').on(t.userId, t.updatedAt),
    index('essays_item_idx').on(t.trackerItemId),
  ],
);

/** Read-only parent view. Revoking deletes the row. */
export const shareLinks = sqliteTable(
  'share_links',
  {
    token: text('token').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    scope: text('scope', { enum: SHARE_SCOPES }).notNull(),
    itemId: integer('item_id').references(() => trackerItems.id, { onDelete: 'cascade' }),
    /** The language the parent reads the page in. */
    lang: text('lang', { enum: ['tk', 'ru', 'en'] })
      .notNull()
      .default('tk'),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('share_links_user_idx').on(t.userId),
    check('share_links_scope', oneOf(t.scope, SHARE_SCOPES)),
    check(
      'share_links_item',
      sql`(${t.scope} = 'item' and ${t.itemId} is not null) or (${t.scope} = 'tracker' and ${t.itemId} is null)`,
    ),
  ],
);

export const reminderLog = sqliteTable(
  'reminder_log',
  {
    trackerItemId: integer('tracker_item_id')
      .notNull()
      .references(() => trackerItems.id, { onDelete: 'cascade' }),
    daysBefore: integer('days_before').notNull(),
    sentAt: integer('sent_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.trackerItemId, t.daysBefore] }),
    check('reminder_log_days_before', oneOf(t.daysBefore, REMINDER_DAYS)),
  ],
);

/** "Remind me in 3 days" from a Telegram reminder: sent again on `remind_on`, then deleted. */
export const reminderSnoozes = sqliteTable(
  'reminder_snoozes',
  {
    trackerItemId: integer('tracker_item_id')
      .primaryKey()
      .references(() => trackerItems.id, { onDelete: 'cascade' }),
    /** `YYYY-MM-DD`, Ashgabat. */
    remindOn: text('remind_on').notNull(),
  },
  (t) => [index('reminder_snoozes_remind_on_idx').on(t.remindOn)],
);

/** Test registration reminders already sent: one per student, sitting and mark. */
export const testReminderLog = sqliteTable(
  'test_reminder_log',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    testDateId: integer('test_date_id')
      .notNull()
      .references(() => testDates.id, { onDelete: 'cascade' }),
    daysBefore: integer('days_before').notNull(),
    sentAt: integer('sent_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.testDateId, t.daysBefore] }),
    check('test_reminder_log_days_before', oneOf(t.daysBefore, TEST_REMINDER_DAYS)),
  ],
);

// ---------------------------------------------------------------------------
// Discussions
// ---------------------------------------------------------------------------

export const topics = sqliteTable('topics', {
  slug: text('slug').primaryKey(),
  sort: integer('sort').notNull(),
});

export const threads = sqliteTable(
  'threads',
  {
    id: integer('id').primaryKey(),
    topicSlug: text('topic_slug')
      .notNull()
      .references(() => topics.slug),
    title: text('title').notNull(),
    body: text('body').notNull(),
    authorId: text('author_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    universityId: integer('university_id').references(() => universities.id, {
      onDelete: 'set null',
    }),
    programId: integer('program_id').references(() => programs.id, { onDelete: 'set null' }),
    lang: text('lang', { enum: ['tk', 'ru', 'en'] }).notNull(),
    status: text('status', { enum: POST_STATUSES }).notNull().default('open'),
    helpedReplyId: integer('helped_reply_id').references((): AnySQLiteColumn => replies.id, {
      onDelete: 'set null',
    }),
    replyCount: integer('reply_count').notNull().default(0),
    lastActivityAt: integer('last_activity_at', { mode: 'timestamp_ms' })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    createdAt: createdAt(),
  },
  (t) => [
    index('threads_topic_activity_idx').on(t.topicSlug, t.lastActivityAt),
    index('threads_university_idx').on(t.universityId),
    index('threads_program_idx').on(t.programId),
    index('threads_author_idx').on(t.authorId, t.createdAt),
    // "New in Discussions" across all boards.
    index('threads_status_activity_idx').on(t.status, t.lastActivityAt),
    check('threads_status', oneOf(t.status, POST_STATUSES)),
    check('threads_lang', oneOf(t.lang, ['tk', 'ru', 'en'])),
  ],
);

export const replies = sqliteTable(
  'replies',
  {
    id: integer('id').primaryKey(),
    threadId: integer('thread_id')
      .notNull()
      .references((): AnySQLiteColumn => threads.id, { onDelete: 'cascade' }),
    authorId: text('author_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    helpfulCount: integer('helpful_count').notNull().default(0),
    status: text('status', { enum: POST_STATUSES }).notNull().default('open'),
    createdAt: createdAt(),
  },
  (t) => [
    index('replies_thread_idx').on(t.threadId, t.createdAt),
    index('replies_author_idx').on(t.authorId, t.createdAt),
    check('replies_status', oneOf(t.status, POST_STATUSES)),
  ],
);

/** One helpful vote per user per reply. */
export const replyVotes = sqliteTable(
  'reply_votes',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    replyId: integer('reply_id')
      .notNull()
      .references(() => replies.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.replyId] }),
    index('reply_votes_reply_idx').on(t.replyId),
  ],
);

/** Three reports hide a post until an admin reviews it. One report per user per post. */
export const reports = sqliteTable(
  'reports',
  {
    id: integer('id').primaryKey(),
    targetType: text('target_type', { enum: REPORT_TARGETS }).notNull(),
    targetId: integer('target_id').notNull(),
    reporterId: text('reporter_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    reason: text('reason').notNull(),
    /** Set when an admin keeps the post visible: reviewed reports no longer count toward hiding. */
    reviewed: integer('reviewed', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('reports_target_reporter_unique').on(t.targetType, t.targetId, t.reporterId),
    index('reports_created_idx').on(t.createdAt),
    // The admin queue: posts with reports nobody has reviewed yet.
    index('reports_reviewed_target_idx').on(t.reviewed, t.targetType, t.targetId),
    check('reports_target_type', oneOf(t.targetType, REPORT_TARGETS)),
  ],
);

/** "Studies here" and "Clavis team" badges. Pending requests have verified_at null. */
export const userBadges = sqliteTable(
  'user_badges',
  {
    id: integer('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    type: text('type', { enum: BADGE_TYPES }).notNull(),
    universityId: integer('university_id').references(() => universities.id, {
      onDelete: 'cascade',
    }),
    verifiedBy: text('verified_by').references(() => user.id, { onDelete: 'set null' }),
    verifiedAt: integer('verified_at', { mode: 'timestamp_ms' }),
    /** The student's short note with a "Studies here" request, for the admin who checks it. */
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    index('user_badges_user_idx').on(t.userId),
    index('user_badges_pending_idx').on(t.verifiedAt),
    check('user_badges_type', oneOf(t.type, BADGE_TYPES)),
    check(
      'user_badges_university',
      sql`(${t.type} = 'studies_here' and ${t.universityId} is not null) or (${t.type} = 'team' and ${t.universityId} is null)`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

/**
 * From the old "Report a mistake" form. Kept as it was; since 0019 its rows are
 * copied into `requests` and new reports go there.
 */
export const mistakeReports = sqliteTable(
  'mistake_reports',
  {
    id: integer('id').primaryKey(),
    entityType: text('entity_type', { enum: ENTITY_TYPES }).notNull(),
    entityId: text('entity_id').notNull(),
    message: text('message').notNull(),
    status: text('status', { enum: MISTAKE_STATUSES }).notNull().default('open'),
    createdAt: createdAt(),
  },
  (t) => [
    index('mistake_reports_status_idx').on(t.status, t.createdAt),
    check('mistake_reports_status', oneOf(t.status, MISTAKE_STATUSES)),
  ],
);

/**
 * Requests to the Clavis team: a fix to a record, a missing university, a
 * broken page, a translation, a feature idea or anything else. Sign-in is
 * needed to send one (5 a day). Private ones are seen by the sender and admins
 * only; public ones are on the requests board, where signed-in students vote.
 * `user_id` is null only for rows copied from the old mistake reports.
 */
export const requests = sqliteTable(
  'requests',
  {
    id: integer('id').primaryKey(),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: REQUEST_KINDS }).notNull(),
    visibility: text('visibility', { enum: REQUEST_VISIBILITIES }).notNull().default('private'),
    /** The record a "wrong or old info" request is about. Both or neither. */
    entityType: text('entity_type', { enum: REQUEST_TARGETS }),
    entityId: integer('entity_id'),
    field: text('field', { enum: REQUEST_FIELDS }),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    /** The new price, date or wording the sender suggests. */
    proposedValue: text('proposed_value'),
    /** Where the sender saw it (https only). */
    sourceUrl: text('source_url'),
    /** The Clavis page a broken-page or translation request is about (a same-site path). */
    pagePath: text('page_path'),
    lang: text('lang', { enum: ['tk', 'ru', 'en'] }).notNull(),
    status: text('status', { enum: REQUEST_STATUSES }).notNull().default('new'),
    /** Set by an admin to take a public request off the board. */
    hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
    /** The team's answer, shown to the sender (and on the board when public). */
    adminNote: text('admin_note'),
    voteCount: integer('vote_count').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [
    index('requests_user_created_idx').on(t.userId, t.createdAt),
    index('requests_board_votes_idx').on(t.visibility, t.hidden, t.voteCount, t.createdAt),
    index('requests_board_new_idx').on(t.visibility, t.hidden, t.createdAt),
    index('requests_status_idx').on(t.status, t.createdAt),
    check('requests_kind', oneOf(t.kind, REQUEST_KINDS)),
    check('requests_visibility', oneOf(t.visibility, REQUEST_VISIBILITIES)),
    check('requests_status', oneOf(t.status, REQUEST_STATUSES)),
    check(
      'requests_entity_type',
      sql`${t.entityType} is null or ${oneOf(t.entityType, REQUEST_TARGETS)}`,
    ),
    check('requests_field', sql`${t.field} is null or ${oneOf(t.field, REQUEST_FIELDS)}`),
    check('requests_entity_pair', sql`(${t.entityType} is null) = (${t.entityId} is null)`),
  ],
);

/** One vote per student per public request (not on their own). */
export const requestVotes = sqliteTable(
  'request_votes',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    requestId: integer('request_id')
      .notNull()
      .references(() => requests.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.requestId] }),
    index('request_votes_request_idx').on(t.requestId),
  ],
);

/**
 * How many units of a currency one US dollar buys, and the day it was checked.
 * Used to turn official tuition amounts into USD. Manat is kept in `settings`
 * (usd_tmt_rate), because it is shown beside every dollar amount.
 */
export const currencyRates = sqliteTable(
  'currency_rates',
  {
    /** ISO 4217 code, e.g. 'MYR'. Never 'USD'. */
    code: text('code').primaryKey(),
    perUsd: real('per_usd').notNull(),
    /** `YYYY-MM-DD` the rate was checked. */
    rateDate: text('rate_date').notNull(),
  },
  (t) => [
    check(
      'currency_rates_code',
      sql`length(${t.code}) = 3 and ${t.code} = upper(${t.code}) and ${t.code} <> 'USD'`,
    ),
    check('currency_rates_per_usd', sql`${t.perUsd} > 0`),
  ],
);

/** Key/value settings, e.g. usd_tmt_rate and usd_tmt_rate_date. */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/** Every admin write. */
export const auditLog = sqliteTable(
  'audit_log',
  {
    id: integer('id').primaryKey(),
    adminId: text('admin_id').references(() => user.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    diff: text('diff', { mode: 'json' }).$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_log_created_idx').on(t.createdAt),
    index('audit_log_entity_idx').on(t.entityType, t.entityId),
  ],
);

/**
 * AI reviews saved by the hash of what was asked (src/lib/ai/store.ts), so the
 * same facts never spend Gemini quota twice. No user id is stored; `personal`
 * rows (built from a student's answers) are deleted sooner. `created_at` is an
 * ISO timestamp.
 */
export const aiAnswers = sqliteTable(
  'ai_answers',
  {
    key: text('key').primaryKey(),
    kind: text('kind').notNull(),
    lang: text('lang').notNull(),
    personal: integer('personal').notNull(),
    body: text('body').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('ai_answers_created_idx').on(t.createdAt)],
);

/** Real Gemini calls per day: subject `global`, `user:<id>` or `ip:<hash>`. */
export const aiUsage = sqliteTable(
  'ai_usage',
  {
    day: text('day').notNull(),
    subject: text('subject').notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.subject] })],
);

/**
 * A list published by Turkmenistan's Ministry of Education, as copied from its
 * own page (bilim.gov.tm/reyting): which view of the page, when it was read and
 * how much of it was read. `complete` false means rows may be missing, so "not
 * on the list" can't be read as "not approved".
 */
export const ministryLists = sqliteTable(
  'ministry_lists',
  {
    id: integer('id').primaryKey(),
    /** Stable name of the view, e.g. 'payments_2026' ("Töleg geçýänler", 2026). */
    code: text('code').notNull(),
    titleEn: text('title_en').notNull(),
    titleTk: text('title_tk').notNull(),
    titleRu: text('title_ru').notNull(),
    sourceUrl: text('source_url').notNull(),
    lastChecked: text('last_checked').notNull(),
    /** Rows copied from the page. */
    rowsRead: integer('rows_read').notNull(),
    complete: integer('complete', { mode: 'boolean' }).notNull().default(false),
    noteEn: text('note_en'),
    noteTk: text('note_tk'),
    noteRu: text('note_ru'),
  },
  (t) => [uniqueIndex('ministry_lists_code_unique').on(t.code)],
);

/**
 * One row of a Ministry list, spelled as the Ministry spells it (the same
 * university can appear more than once, once per ranking). `passes` is the
 * row's own result: false where the page marks it "Geçenok". `university_id`
 * links the row to the Clavis university it names, where there is one.
 * Searched through `ministry_search` (FTS5, rowid = id; migration 0018).
 */
export const ministryListEntries = sqliteTable(
  'ministry_list_entries',
  {
    id: integer('id').primaryKey(),
    listId: integer('list_id')
      .notNull()
      .references(() => ministryLists.id, { onDelete: 'cascade' }),
    /** The row's number on the Ministry's page. */
    position: integer('position').notNull(),
    name: text('name').notNull(),
    /** ISO 3166 alpha-2; 'XN' for Northern Cyprus, which has no code of its own. */
    countryCode: text('country_code').notNull(),
    countryEn: text('country_en').notNull(),
    countryTk: text('country_tk').notNull(),
    countryRu: text('country_ru').notNull(),
    passes: integer('passes', { mode: 'boolean' }).notNull(),
    universityId: integer('university_id').references(() => universities.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    uniqueIndex('ministry_list_entries_position_unique').on(t.listId, t.position),
    index('ministry_list_entries_country_idx').on(t.listId, t.countryCode, t.name),
    index('ministry_list_entries_university_idx').on(t.universityId),
  ],
);
