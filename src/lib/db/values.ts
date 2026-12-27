/**
 * Allowed values for enum-like columns. The schema turns each list into a CHECK
 * constraint, and filters and admin forms validate against the same lists.
 * Labels for these codes live in src/i18n (added with the screens that show them).
 */

export const PROGRAM_LEVELS = ['bachelor', 'foundation', 'language'] as const;
export type ProgramLevel = (typeof PROGRAM_LEVELS)[number];

/** Levels that count as a pre-year (the `from` side of a pathway). */
export const PRE_YEAR_LEVELS = [
  'foundation',
  'language',
] as const satisfies readonly ProgramLevel[];
export type PreYearLevel = (typeof PRE_YEAR_LEVELS)[number];

export const PROVIDER_TYPES = ['university', 'college'] as const;
export type ProviderType = (typeof PROVIDER_TYPES)[number];

export const MINISTRY_STATUSES = ['approved', 'not_listed', 'unchecked'] as const;
export type MinistryStatus = (typeof MINISTRY_STATUSES)[number];

export const UNIVERSITY_TYPES = ['public', 'private'] as const;
export type UniversityType = (typeof UNIVERSITY_TYPES)[number];

/** Fields of study, used by the "field" filter. Language years have no field. */
export const FIELDS = [
  'business',
  'computing',
  'engineering',
  'medicine',
  'law',
  'sciences',
  'social_sciences',
  'arts',
  'education',
  'architecture',
] as const;
export type Field = (typeof FIELDS)[number];

/** yes / no / unknown facts. Unknown is shown as unknown, never guessed. */
export const TRI_STATES = ['yes', 'no', 'unknown'] as const;
export type TriState = (typeof TRI_STATES)[number];

/** City facts (`city_facts`), for Find my match and the university page. */
export const CITY_SIZES = ['big', 'city', 'small_town'] as const;
export type CitySize = (typeof CITY_SIZES)[number];
export const CLIMATES = ['cold_winters', 'mild', 'hot'] as const;
export type Climate = (typeof CLIMATES)[number];
export const SAFETY_LEVELS = ['lower_concern', 'medium', 'higher_concern'] as const;
export type SafetyLevel = (typeof SAFETY_LEVELS)[number];
export const STUDENT_LIFE = ['lively', 'some', 'quiet'] as const;
export type StudentLife = (typeof STUDENT_LIFE)[number];
export const TURKMEN_PRESENCE = ['many', 'some', 'few'] as const;
export type TurkmenPresence = (typeof TURKMEN_PRESENCE)[number];

/** How hard admission is, set by an admin from a source (universities, programs). */
export const COMPETITIVENESS = ['open', 'competitive', 'very_competitive'] as const;
export type Competitiveness = (typeof COMPETITIVENESS)[number];

export const COVERAGES = ['full', 'partial'] as const;
export type Coverage = (typeof COVERAGES)[number];

/** What a scholarship pays for (`scholarships.covers`). */
export const COVERS = ['tuition', 'stipend', 'housing', 'flights', 'insurance'] as const;
export type Cover = (typeof COVERS)[number];

/** Documents a program asks for (`programs.requirements.documents`). Tracker tasks are made from these. */
export const DOCUMENTS = [
  'passport',
  'school_certificate',
  'transcript',
  'motivation_letter',
  'recommendation_letter',
  'cv',
  'portfolio',
  'medical_certificate',
  'photos',
  'application_fee',
] as const;
export type DocumentCode = (typeof DOCUMENTS)[number];

export const SAVED_ITEM_TYPES = ['program', 'university', 'scholarship'] as const;
export type SavedItemType = (typeof SAVED_ITEM_TYPES)[number];

export const TRACKER_STAGES = [
  'planning',
  'preparing',
  'submitted',
  'accepted',
  'waitlisted',
  'rejected',
  'enrolled',
] as const;
export type TrackerStage = (typeof TRACKER_STAGES)[number];

export const SHARE_SCOPES = ['tracker', 'item'] as const;
export type ShareScope = (typeof SHARE_SCOPES)[number];

export const REMINDER_DAYS = [30, 7, 1] as const;
export type ReminderDays = (typeof REMINDER_DAYS)[number];

/**
 * Admission tests a program can ask for, with a page on where a student in
 * Turkmenistan can sit each one (`test_centres`). TR-YÖS is `yos`, the Russian
 * TRKI / TORFL is `trki`.
 */
export const TEST_CODES = [
  'ielts',
  'toefl',
  'duolingo',
  'sat',
  'pte',
  'yos',
  'muet',
  'trki',
] as const;
export type TestCode = (typeof TEST_CODES)[number];

/** A test centre is a place to go, or the test is taken online at home. */
export const TEST_MODES = ['in_person', 'online'] as const;
export type TestMode = (typeof TEST_MODES)[number];

/** Days before a test's registration closes that a tracker reminder goes out. */
export const TEST_REMINDER_DAYS = [7, 1] as const;
export type TestReminderDays = (typeof TEST_REMINDER_DAYS)[number];

export const REMINDER_CHANNELS = ['email', 'telegram', 'none'] as const;
export type ReminderChannel = (typeof REMINDER_CHANNELS)[number];

export const USER_ROLES = ['student', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const POST_STATUSES = ['open', 'hidden'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export const REPORT_TARGETS = ['thread', 'reply'] as const;
export type ReportTarget = (typeof REPORT_TARGETS)[number];

export const BADGE_TYPES = ['studies_here', 'team'] as const;
export type BadgeType = (typeof BADGE_TYPES)[number];

export const MISTAKE_STATUSES = ['open', 'resolved', 'dismissed'] as const;
export type MistakeStatus = (typeof MISTAKE_STATUSES)[number];

/** What a visitor can ask the Clavis team for (src/lib/requests.ts). */
export const REQUEST_KINDS = [
  'data',
  'missing',
  'broken',
  'translation',
  'feature',
  'other',
] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

/** Which part of a record a "wrong or old info" request is about. */
export const REQUEST_FIELDS = [
  'tuition',
  'deadline',
  'requirements',
  'ministry',
  'scholarship',
  'other',
] as const;
export type RequestField = (typeof REQUEST_FIELDS)[number];

/** Records a request can point at (the same ones "Report a mistake" covered). */
export const REQUEST_TARGETS = ['university', 'college', 'program', 'scholarship'] as const;
export type RequestTarget = (typeof REQUEST_TARGETS)[number];

/** Private: only the sender and admins see it. Public: on the requests board, with votes. */
export const REQUEST_VISIBILITIES = ['private', 'public'] as const;
export type RequestVisibility = (typeof REQUEST_VISIBILITIES)[number];

export const REQUEST_STATUSES = ['new', 'in_progress', 'done', 'declined'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/** Entity types that carry translated text in `translations`. */
export const ENTITY_TYPES = [
  'country',
  'university',
  'college',
  'program',
  'scholarship',
  'topic',
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

/** The six discussion boards, in display order. */
export const TOPIC_SLUGS = [
  'choosing-a-country',
  'scholarships',
  'documents-and-visas',
  'tests',
  'life-abroad',
  'for-parents',
] as const;
