# Find my match Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the four quick questions on Home with a personal, one-question-per-screen "Find my match" flow at `/[lang]/match` that suggests majors, ranks bachelor's programs with reasons and a Good chance / Ambitious label, and lists the universities they belong to.

**Architecture:** Server-rendered step pages (Astro, `prerender = false`) that work with JavaScript off. During the flow the answers live in a session cookie (`clavis_match`): each step POSTs, the server validates and merges, sets the cookie and 303-redirects to the next step (POST-redirect-GET, so Back and refresh behave). The site's CSS cross-document `@view-transition` animates steps without JS. A small island mirrors the answers to `localStorage` (and the profile when signed in) and restores them on a return visit. Matching is a pure module (`src/lib/match/`): one indexed D1 query loads bachelor's candidates, the scoring runs in memory.

**Tech Stack:** Astro 7 + React islands, Cloudflare Workers, D1 + Drizzle, Workers Cache API, Zod, Vitest, Playwright, plain CSS with tokens.

**Spec:** `docs/superpowers/specs/2026-12-15-match-flow-design.md` (read it first; this plan argues from it). Mockups: `docs/superpowers/specs/match-mockups/`.

## Deviations from the spec (builder calls, keep them)

- Flow state without JS: a session cookie (`clavis_match`, `Path=/`, `SameSite=Lax`, `HttpOnly`, `Secure` outside dev, no `Max-Age`), not hidden fields. Grades never go in a URL. The Privacy line mentions it.
- Candidate cache: Workers Cache API (`caches.default`, same as the page cache) keyed by build + `data_version` + coarse filters, not KV (KV free tier: 1,000 writes/day).
- The tests-and-grades step slug is `scores` (the spec's `results` would clash with `/match/results`).
- Results list bachelor's programs only; a foundation/language year appears as the **path** on the bachelor's card ("1 + 4 = 5 years"), never as a separate result.
- Steps animate via CSS view transitions, so there is no step-switching island.

## Global Constraints

- Colors, type, spacing, radius only via CSS variables in `src/styles/tokens.css`; no raw hex in components (`tests/unit/no-raw-colours.test.ts` enforces).
- Every UI string through `src/i18n`; add each key to `tk.json`, `ru.json` and `en.json` together (`tests/unit/i18n.test.ts` enforces). Write tk/ru copy with the `turkmen-writing` skill.
- Pages work with JavaScript off. `/match/*` pages are personal: never page-cached (`cachePolicy` returns null for them).
- Every D1 query on a public page uses an index (`tests/unit/db/query-plans.test.ts` pattern). Validate all input with Zod.
- Real HTML controls, visible focus, 44 px touch targets (option cards min 64 px), 4.5:1 contrast, `flex-shrink: 0` on fixed-height controls.
- Unknown is shown as unknown ("Cost not confirmed", "Chance not confirmed", "Safety not confirmed"); never estimates. Every public fact shows Last checked and Source.
- Show total years of a path as a fact; no advice about reporting study years.
- Reasons/chips only from stored facts. Never "career rate", "dorms" or anything not in the data.
- No age, name or phone; grades only as an average out of 5.
- Commits small, messages clear, end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Don't push or deploy.

## Review Focus

1. **Decimal comma.** ru/tk users type `4,6` and `6,5`. Grade and every score field must accept a comma as the decimal separator → test in Task 4 (`parses a decimal comma`).
2. **Switching the fork.** Going back from "Not sure" to "Yes" (or the reverse) must clear the other branch's answers, or stale subjects keep suggesting majors → test in Task 4 (`switching knowsMajor clears the other branch`).
3. **Blocked storage / no cookie.** `localStorage` throws in some Telegram webviews and private mode; a step or results page opened with no cookie must redirect to `/match` rather than error → tests in Task 9 (`results without answers redirects to start`) and Task 11 (`storage that throws is ignored`).
4. **"Anywhere" with no filters.** No countries, any language, no field → the biggest candidate set; it must stay indexed and capped at `CANDIDATE_CAP` → test in Task 7 (`anywhere is capped and indexed`).
5. **Everything excluded.** All candidates dropped (tiny budget, Basic band, full funding only) must show the empty state with a concrete relaxation, never a blank page → test in Task 8 (`empty results suggest the budget step that brings most back`).

---

## File map

| File                                                                                                                                                                                                     | Responsibility                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `migrations/0014_match_data.sql` (+ drizzle meta)                                                                                                                                                        | `city_facts` table; competitiveness columns on `universities` and `programs`; requirement JSON migration |
| `src/lib/db/values.ts`                                                                                                                                                                                   | new enums                                                                                                |
| `src/lib/db/schema.ts`                                                                                                                                                                                   | `cityFacts` table, new columns, `ProgramRequirements` fields, `profiles.quiz` type                       |
| `scripts/seed-data.ts`                                                                                                                                                                                   | demo city facts, competitiveness, minimums                                                               |
| `src/lib/db/catalog.ts`                                                                                                                                                                                  | load city facts + competitiveness for the university page                                                |
| `src/components/CityFacts.astro`, `src/components/Requirements.astro`                                                                                                                                    | public display                                                                                           |
| `src/lib/admin/city-facts.ts`, `src/pages/admin/cities.astro`, `src/lib/admin/types/{universities,programs}.ts`, `src/lib/admin/competitiveness.ts`                                                      | admin                                                                                                    |
| `src/lib/import/records.ts`, `docs/records.schema.json`, `docs/data-format.md`                                                                                                                           | import format                                                                                            |
| `src/lib/match/answers.ts`                                                                                                                                                                               | answer types, Zod, v1→v2, form parsing, step order                                                       |
| `src/lib/match/tuning.ts`                                                                                                                                                                                | every tunable constant                                                                                   |
| `src/lib/match/interests.ts`                                                                                                                                                                             | subject/work → field points, `suggestMajors`                                                             |
| `src/lib/match/concordance.ts`                                                                                                                                                                           | TOEFL/Duolingo → IELTS tables                                                                            |
| `src/lib/match/score.ts`                                                                                                                                                                                 | bands, chance, exclusions, soft score, reasons, `rankPrograms`                                           |
| `src/lib/match/candidates.ts`                                                                                                                                                                            | candidate query + Cache API wrapper                                                                      |
| `src/lib/match/results.ts`                                                                                                                                                                               | `findMatchResults` orchestrator                                                                          |
| `src/lib/match/cookie.ts`                                                                                                                                                                                | read/write the `clavis_match` cookie                                                                     |
| `src/layouts/MatchLayout.astro`, `src/components/match/*.astro`                                                                                                                                          | step page chrome, option cards, results cards                                                            |
| `src/pages/[lang]/match/index.astro`, `[step].astro`, `results.astro`, `fragment.ts`                                                                                                                     | routes                                                                                                   |
| `src/islands/MatchMemory.tsx`, `src/islands/HomeMatches.tsx`                                                                                                                                             | localStorage/profile sync; Home top 3                                                                    |
| `src/islands/account-client.ts`, `src/lib/account.ts`, `src/pages/api/me.ts`                                                                                                                             | stored answers v2                                                                                        |
| removed: `src/islands/QuickQuestions.tsx`, `src/styles/quick-questions.css`, `src/pages/[lang]/matches.astro`, `src/components/MatchesList.astro`, `src/lib/matches.ts`, `tests/unit/db/matches.test.ts` | old quiz                                                                                                 |

---

### Task 1: Data model, migration and demo data

**Files:**

- Modify: `src/lib/db/values.ts`, `src/lib/db/schema.ts`, `scripts/seed-data.ts`
- Create: `migrations/0014_match_data.sql` (via `pnpm db:generate`, then append the data migration statement)
- Test: `tests/unit/db/schema.test.ts`, `tests/unit/db/seed.test.ts`

**Interfaces:**

- Produces (values.ts):
  `CITY_SIZES = ['big','city','small_town']`, `CLIMATES = ['cold_winters','mild','hot']`, `SAFETY_LEVELS = ['lower_concern','medium','higher_concern']`, `STUDENT_LIFE = ['lively','some','quiet']`, `TURKMEN_PRESENCE = ['many','some','few']`, `COMPETITIVENESS = ['open','competitive','very_competitive']`, with types `CitySize`, `Climate`, `SafetyLevel`, `StudentLife`, `TurkmenPresence`, `Competitiveness`.
- Produces (schema.ts):
  `cityFacts` table `city_facts`: PK (`country_code` → countries.code, `city`); for each fact `f` in size, climate, safety, student_life, turkmen_students: `f` (enum, nullable), `f_source_url` (text, nullable), `f_last_checked` (text, nullable); check constraint per fact that value, source and date are all null or all set.
  `universities` and `programs` gain `competitiveness` (enum, nullable), `competitiveness_basis`, `competitiveness_source_url`, `competitiveness_last_checked` (text, nullable), with the same all-or-nothing check.
  `ProgramRequirements` gains `toeflMin: number | null`, `duolingoMin: number | null`, `satMin: number | null`, `gradeMin5: number | null`; the column default JSON includes them as null.
  `profiles.quiz` type becomes `StoredQuiz` (= `QuizAnswersV1 | MatchAnswers`; rename today's `QuizAnswers` to `QuizAnswersV1`, import `MatchAnswers` as a type from `src/lib/match/answers.ts`, created in Task 4; until then declare it there as a placeholder `export interface MatchAnswers { version: 2 }` and fill it in Task 4).

- [ ] **Step 1: Write failing tests** in `schema.test.ts`:
      `city_facts rejects a value without source and date` (insert `size:'big'` with null source → throws), `city_facts accepts all-null and all-set`, `competitiveness needs basis, source and date`, `0014 moves TOEFL, Duolingo and SAT out of otherTests` (insert a program row with `otherTests:[{name:'TOEFL',min:'80'},{name:'SAT',min:'1200'},{name:'GRE',min:null}]` _before_ applying 0014 using `migrationStatements()` split at the 0014 boundary, then apply 0014 and expect `toeflMin:80, satMin:1200, otherTests:[{name:'GRE',min:null}]`).
- [ ] **Step 2: Run** `pnpm test tests/unit/db/schema.test.ts` → FAIL (no table/columns).
- [ ] **Step 3: Implement** values, schema, `pnpm db:generate`, rename the file to `0014_match_data.sql`, append one `UPDATE programs SET requirements = json_set(...)` statement (after `--> statement-breakpoint`) that moves numeric TOEFL / Duolingo / SAT minimums out of `otherTests` (match names case-insensitively: `toefl`, `toefl ibt`, `duolingo`, `sat`) and adds the four keys as null where missing.
- [ ] **Step 4: Seed.** In `seed-data.ts` add `cityFacts` to the demo data shape and `loadDemoData`: facts for Istanbul (big, mild, medium, lively, many), Ankara (big, cold_winters, lower_concern, some, some), Budapest (big, mild, lower_concern, lively, few); leave London and the Russian city with no row. Competitiveness: the GB university with `rankingQs: 50` → `very_competitive` (basis "Demo: acceptance rate 9%"), the `rankingQs: 100` one → `competitive`, the TR universities → `open`, leave HU unset; one program override (the GB engineering program, `very_competitive`). Minimums: program 102 `satMin: 1200`, one GB program `gradeMin5: 4.5`. Keep every existing id and value unchanged (existing tests depend on them). Add a `seed.test.ts` case `demo data has known and not-confirmed city facts`.
- [ ] **Step 5: Run** `pnpm test tests/unit/db` → PASS; `pnpm db:migrate && pnpm db:seed` locally → no error.
- [ ] **Step 6: Commit** `Match data: city facts, competitiveness and test minimums`.

### Task 2: Show the new facts on public pages

**Files:**

- Create: `src/components/CityFacts.astro`
- Modify: `src/lib/db/catalog.ts` (university page loader), `src/pages/[lang]/universities/[slug].astro`, `src/components/Requirements.astro`, `src/lib/requirements.ts`, i18n ×3
- Test: `tests/unit/db/catalog.test.ts`, `tests/unit/requirements.test.ts`, `tests/e2e/m2.spec.ts`

**Interfaces:**

- Produces: `export interface Sourced<T> { value: T; sourceUrl: string; lastChecked: string }`, `export interface CityFactsView { size: Sourced<CitySize> | null; climate: Sourced<Climate> | null; safety: Sourced<SafetyLevel> | null; studentLife: Sourced<StudentLife> | null; turkmenStudents: Sourced<TurkmenPresence> | null }` and `export interface CompetitivenessView { level: Competitiveness; basis: string; sourceUrl: string; lastChecked: string }` in `src/lib/db/queries.ts`; `rowToCityFacts(row: typeof cityFacts.$inferSelect | null): CityFactsView` and `toCompetitiveness(row): CompetitivenessView | null` in the same file (Task 7 reuses both).
- The university page data gains `city: CityFactsView` and `competitiveness: CompetitivenessView | null`.

- [ ] **Step 1: Failing tests:** `catalog.test.ts` › `university page carries city facts and admission level` (Istanbul university: `city.size.value === 'big'`, `competitiveness.level === 'open'`; HU university: `competitiveness === null`, Budapest facts present). `requirements.test.ts` › `lists TOEFL, Duolingo, SAT and grade minimums`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** `CityFacts.astro`: a SummaryBox-style "The city" box with five rows; a missing fact shows `cityFacts.notConfirmed` ("Not confirmed"); each row has Source + Last checked like `Fact.astro`. University summary gets an "Admission" row: `Very competitive · Acceptance rate 9%` with source, or "Not confirmed". Requirements shows the four new minimums when set (grade as `4.5 / 5`).
- [ ] **Step 4:** i18n keys `city.title`, `city.size.{big,city,small_town}`, `city.climate.*`, `city.safety.*` ("Lower safety concern" / "Medium safety concern" / "Higher safety concern"), `city.studentLife.*`, `city.turkmen.*` ("Many Turkmen students" / "Some" / "Few"), `city.notConfirmed`, `admission.title`, `admission.{open,competitive,very_competitive}`, `requirements.toefl|duolingo|sat|grade` in en/ru/tk.
- [ ] **Step 5:** e2e in `m2.spec.ts`: `university page shows The city and Admission` (phone + desktop).
- [ ] **Step 6: Run** `pnpm test && pnpm e2e tests/e2e/m2.spec.ts` → PASS. **Commit** `University pages show city facts and admission level`.

### Task 3: Admin forms and the import format

**Files:**

- Create: `src/lib/admin/city-facts.ts`, `src/lib/admin/competitiveness.ts`
- Modify: `src/pages/admin/cities.astro`, `src/lib/admin/types/universities.ts`, `src/lib/admin/types/programs.ts`, `src/lib/import/records.ts`, `docs/records.schema.json` (regenerate: `node scripts/import-records.ts --schema`), `docs/data-format.md`, i18n ×3
- Test: `tests/unit/admin.test.ts`, `tests/unit/import.test.ts`, `tests/e2e/m7.spec.ts`

**Interfaces:**

- Produces: `readCityFacts(values: Record<string,string>, today: string): { row: CityFactsRow; errors: Partial<Record<string, MessageKey>> }` (each fact: empty value clears it; a value needs a valid http(s) source and a date ≤ today, like `readLivingCost`).
  `readCompetitiveness(values, today): { value: {level, basis, sourceUrl, lastChecked} | null; errors }`.
  `suggestCompetitiveness(r: {rankingQs, rankingThe, rankingArwu, rankingMoscow}): Competitiveness | null` — best position ≤ 100 → `very_competitive`, ≤ 500 → `competitive`, any other position → `open`, no ranking → null (thresholds from `tuning.ts` `SUGGEST_VERY = 100`, `SUGGEST_COMPETITIVE = 500`; create `tuning.ts` here).

- [ ] **Step 1: Failing tests** (`admin.test.ts`): `city facts need a source and date per fact`, `an empty city fact clears it`, `competitiveness suggestion from rankings` (50 → very, 300 → competitive, 600 → open, none → null), `suggestion is never saved without the admin choosing it` (form load for an unset university returns `competitiveness: ''` and a separate `suggestion` value). `import.test.ts`: `imports competitiveness, minimums and city facts`, `rejects a city fact without a source`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** `/admin/cities`: each city row gets a second form "City facts" (five selects with an empty "Not set" option, each with source URL + last checked), saved with `afterAdminWrite` (bumps `data_version`) and an audit entry, exactly like the living-cost form. University and program forms: new section `admin.section.admission` with select (empty = not set), basis, source, last checked; when empty, a hint line "Suggested from rankings: Competitive. Check before saving." (programs: the hint says "Leave empty to use the university's level"). Programs form: four number inputs for the minimums (grade with `step=0.1`, min 2, max 5).
- [ ] **Step 4:** Import format `clavis-records/1` stays backward-compatible: optional `competitiveness` object on universities and programs, optional `toeflMin|duolingoMin|satMin|gradeMin5` in program requirements, new optional top-level `cityFacts` array (`{country, city, size?: {value, sourceUrl, lastChecked}, …}`). Regenerate the JSON schema; document all of it in `docs/data-format.md` with one example.
- [ ] **Step 5: Run** `pnpm test`, `pnpm e2e tests/e2e/m7.spec.ts` (add `admin saves city facts` case) → PASS. **Commit** `Admin and import: city facts, admission level, test minimums`.

### Task 4: Answers, validation and step order

**Files:**

- Create/complete: `src/lib/match/answers.ts`
- Modify: `src/lib/account.ts` (replace `quizSchema`), `src/pages/api/me.ts`, `src/islands/account-client.ts`
- Test: `tests/unit/match/answers.test.ts`, `tests/unit/auth.test.ts` (if it covers `/api/me`)

**Interfaces:**

- Produces:
  ```ts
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
  export const STEPS = [
    'start',
    'know',
    'majors',
    'subjects',
    'work',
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
  export interface MatchAnswers {
    /* exactly the spec's QuizAnswersV2, section 5.7 */
  }
  export type Draft = Partial<MatchAnswers> & { version: 2; role: 'student' | 'parent' };
  export const matchAnswersSchema: z.ZodType<MatchAnswers>;
  export const draftSchema: z.ZodType<Draft>;
  export function fromV1(v1: QuizAnswersV1): Draft;
  export function readStored(value: unknown): Draft | null; // v2 draft, or v1 converted, else null
  export function applyStep(
    draft: Draft,
    step: StepSlug,
    form: FormData,
  ): { draft: Draft } | { errors: Partial<Record<string, MessageKey>> };
  export function stepsFor(draft: Draft): StepSlug[]; // 'majors' or 'subjects'+'work' by knowsMajor
  export function nextStep(draft: Draft, step: StepSlug): StepSlug | 'results';
  export function previousStep(draft: Draft, step: StepSlug): StepSlug | 'start-screen';
  export function isComplete(draft: Draft): draft is MatchAnswers & Draft;
  export function firstMissingStep(draft: Draft): StepSlug | null;
  ```
  Form field names = the `MatchAnswers` keys; multi-selects repeat the name (`fields=computing&fields=law`); tests as `ielts`, `toefl`, `duolingo`, `sat` plus toggles `has_ielts` etc.; `countries=any` means anywhere. `start` step also receives `role` from the start screen buttons.
- Validation limits: `fields` ≤ 3, `subjects` ≤ 3, `work` ≤ 2, `priorities` ≤ 2, countries ≤ 12 ISO codes, IELTS 0–9 step 0.5, TOEFL 0–120 int, Duolingo 10–160 int (multiple of 5), SAT 400–1600 (multiple of 10), grade 2.0–5.0 one decimal, budget ∈ `BUDGET_STEPS` (`tuning.ts`: `[5000, 10000, 15000, 25000]`, plus `'more'` and `'unsure'` → null).

- [ ] **Step 1: Failing tests** (`answers.test.ts`): `known-major path is 11 steps, not-sure path is 12` (`stepsFor`), `parses a decimal comma` (`grade5: '4,6'` → 4.6, `ielts: '6,5'` → 6.5), `rejects out-of-range scores with a message key`, `limits multi-selects` (4 fields → error `match.error.tooMany`), `switching knowsMajor clears the other branch` (draft with `subjects` → answering know=yes empties `subjects` and `work`; and the reverse empties `fields`), `anywhere clears picked countries`, `fromV1 keeps countries, field, budget and IELTS`, `readStored accepts v1 and v2, rejects junk`, `next/previous follow the path`, `firstMissingStep finds the first unanswered required step` (`scores` is optional and never "missing").
- [ ] **Step 2: Run** `pnpm test tests/unit/match/answers.test.ts` → FAIL.
- [ ] **Step 3: Implement** `answers.ts`; replace `quizSchema` in `account.ts` with a union that accepts v1 (converted with `fromV1`) and `draftSchema`; `PUT /api/me` stores the v2 draft; `account-client.ts` `readQuiz`/`writeQuiz` become `readAnswers(): Draft | null` / `writeAnswers(d: Draft): void` (same `clavis.quiz` key, try/catch kept), `copyQuizToProfile` renamed `copyAnswersToProfile`.
- [ ] **Step 4: Run** `pnpm test` → PASS (fix callers). **Commit** `Match answers v2: schema, steps and v1 conversion`.

### Task 5: Suggesting majors

**Files:**

- Create: `src/lib/match/interests.ts`
- Test: `tests/unit/match/interests.test.ts`

**Interfaces:**

- Consumes: `SUBJECTS`, `WORK_KINDS` (Task 4), `FIELDS`.
- Produces: `export const INTEREST_POINTS: Record<Subject | WorkKind, Partial<Record<Field, number>>>`;
  `export interface SuggestedMajor { field: Field; points: number; because: (Subject | WorkKind)[] }` (`because` = the 1–2 answers that gave this field the most points, strongest first);
  `export function suggestMajors(subjects: Subject[], work: WorkKind[], available: ReadonlySet<Field>, count = 3): SuggestedMajor[]`.
- Table (first version, my call; Eziz reviews): maths → computing 2, engineering 2, business 1, sciences 1, architecture 1; physics → engineering 3, sciences 2, architecture 1; chemistry → medicine 2, sciences 2, engineering 1; biology → medicine 3, sciences 2; computers → computing 3, engineering 1; languages → education 2, social_sciences 1, law 1, arts 1; literature → arts 2, education 1, law 1; history → social_sciences 2, law 2, education 1; art → arts 3, architecture 2; economics → business 3, social_sciences 1. Work: build → engineering 3, architecture 2; care → medicine 3, education 1, social_sciences 1; business → business 3; create → arts 3, architecture 2; computing → computing 3; rights → law 3, social_sciences 1; teach → education 3; research → sciences 3, medicine 1.

- [ ] **Step 1: Failing tests:** `maths + computers + "Solve problems with computers" suggests computing first`, `biology + care suggests medicine first`, `ties follow FIELDS order`, `skips fields with no programs` (available without `medicine` → medicine never returned), `because lists the strongest answers`, `no answers gives no suggestions`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5:** i18n: `match.subject.*`, `match.work.*`, and the reason template `match.majorReason` ("You enjoy {a} and {b}" / one-item variant `match.majorReasonOne`) in en/ru/tk. **Commit** `Suggest majors from subjects and kinds of work`.

### Task 6: Scoring

**Files:**

- Create: `src/lib/match/concordance.ts`, `src/lib/match/score.ts`; extend `src/lib/match/tuning.ts`
- Test: `tests/unit/match/score.test.ts`, `tests/unit/match/concordance.test.ts`

**Interfaces:**

- Consumes: `MatchAnswers` (Task 4), `SuggestedMajor` (Task 5), `ProgramCard`, `ProviderSummary`, `CityFactsView`, `CompetitivenessView` (Task 2), `ProgramRequirements`.
- Produces:
  ```ts
  // tuning.ts
  export const BAND_STRONG = { grade: 4.6, sat: 1350 };
  export const BAND_SOLID = { grade: 4.0, sat: 1100 };
  export const PRIORITY_WEIGHT = 3;
  export const DEADLINE_SOON_DAYS = 30;
  export const RESULTS_PAGE_SIZE = 10;
  export const HOME_MATCHES = 3;
  export const CANDIDATE_CAP = 500;
  // score.ts
  export interface MatchCandidate {
    program: ProgramCard;
    requirements: ProgramRequirements;
    competitiveness: CompetitivenessView | null; // program's own, else its university's
    city: CityFactsView;
    firstYearUsd: number | null; // confirmed part; null when tuition unknown
    scholarships: { coverage: Coverage; openToTurkmen: TriState }[]; // open ones linked by program, university or country
    pathways: {
      programId: number;
      level: 'foundation' | 'language';
      years: number;
      ieltsMin: number | null;
    }[];
  }
  export type AcademicBand = 'strong' | 'solid' | 'basic' | 'unknown';
  export type Chance = 'good' | 'ambitious' | 'unknown';
  export type DropReason =
    'budget' | 'requirement' | 'pre_year' | 'funding' | 'deadline' | 'competitive';
  export type ReasonCode =
    | 'budget'
    | 'direct'
    | 'language'
    | 'scholarship'
    | 'english'
    | 'big_city'
    | 'small_city'
    | 'turkmen'
    | 'safety'
    | 'short';
  export type Warning =
    | { code: 'cost_unknown' }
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
  export function academicBand(a: Pick<MatchAnswers, 'grade5' | 'tests'>): AcademicBand;
  export function chanceFor(band: AcademicBand, level: Competitiveness | null): Chance | 'excluded';
  export function rankPrograms(
    candidates: MatchCandidate[],
    answers: MatchAnswers,
    opts: { today: string; majors: SuggestedMajor[] },
  ): Ranking;
  // concordance.ts
  export function ieltsEquivalent(test: 'toefl' | 'duolingo', score: number): number | null;
  export const CONCORDANCE_SOURCES: { toefl: string; duolingo: string };
  ```
- Rules: exactly the spec's 5.4 (hard exclusions 1–6 in that order; the first that applies is the drop reason; band table; competitiveness table; soft factors; ×`PRIORITY_WEIGHT` for the two priorities; unknown data = 0; ties Ministry-approved → earlier deadline → name). English check: a student passes the IELTS minimum with IELTS, or with TOEFL/Duolingo via `ieltsEquivalent`; a program's own `toeflMin`/`duolingoMin` is checked directly. Failing English with an allowed pathway whose own `ieltsMin` the student meets (or is null) → `path.kind = 'pathway'` with the shortest such pathway, `warnings` gets `needs_pre_year`. `preYearRequired = 'yes'` also uses the shortest pathway. Reasons: at most 3, ordered by the student's priorities first, each only when the fact is confirmed.
- Concordance: TOEFL iBT → IELTS from ETS's published comparison (0–31 → 4.0, 32–34 → 4.5, 35–45 → 5.0, 46–59 → 5.5, 60–78 → 6.0, 79–93 → 6.5, 94–101 → 7.0, 102–109 → 7.5, 110–114 → 8.0, 115–117 → 8.5, 118–120 → 9.0); Duolingo → IELTS from Duolingo's concordance (10–60 → 4.0 and below, 65–75 → 4.5, 80–90 → 5.0, 95–100 → 5.5, 105–115 → 6.0, 120–125 → 6.5, 130–135 → 7.0, 140 → 7.5, 145–150 → 8.0, 155–160 → 8.5). Verify both tables against the official pages with the `web-fetch` agent before committing and record the URLs in `CONCORDANCE_SOURCES`.

- [ ] **Step 1: Failing tests** (`score.test.ts`, candidates built with a small `candidate(overrides)` factory in the test):
      `a basic or solid profile never gets a very competitive program` (grade 3.8 and grade 4.2 → dropped `competitive`; grade 4.8 → `ambitious`) — the MIT rule;
      `competitive is good chance for solid, ambitious for basic`; `open is good chance for everyone`; `unset competitiveness is chance unknown with a warning`;
      `unknown band treats very competitive as ambitious`;
      `over budget is dropped; unknown tuition stays, last in its tier, with cost_unknown`;
      `a published minimum the student misses drops the program; a missing minimum never does`;
      `TOEFL 95 meets an IELTS 6.5 minimum via concordance`;
      `failing English with an allowed pathway shows the pathway path and total years`;
      `prefer direct entry drops pre-year-required programs; if_needed ranks them after direct ones`;
      `full funding only keeps programs with a full open-to-Turkmen scholarship`;
      `this year drops passed deadlines; next year keeps them; deadline within 30 days warns`;
      `priorities weigh three times` (two candidates differing only in cost vs ranking swap order when priorities swap);
      `unknown facts score zero, never a guess`;
      `reasons are at most three and only confirmed facts`;
      `drop counts add up` (sum of `dropped` + `ranked.length` = candidates).
      `concordance.test.ts`: boundaries of both tables, out-of-range → null.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `Match scoring: bands, chance, exclusions and ranking`.

### Task 7: Candidates query

**Files:**

- Create: `src/lib/match/candidates.ts`
- Modify: `tests/unit/db/query-plans.test.ts`
- Test: `tests/unit/db/match-candidates.test.ts`

**Interfaces:**

- Consumes: `MatchCandidate` (Task 6), `rowToCityFacts`, `toCompetitiveness` (Task 2), `programSearchQuery` building blocks from `queries.ts` (`mainVisible`, `pick`, `PROGRAM_KEYS`, `UNIVERSITY_KEYS`, `COLLEGE_KEYS`, `toSummary`, `loadTexts`, `textRequest`, `openScholarship`, aliases `pw`, `pre`, `sch`, `sp`, `su`).
- Produces:
  ```ts
  export interface CoarseFilters { countries: string[]; fields: Field[]; languages: string[]; otherLanguages: boolean }  // canonical: sorted, deduped
  export function coarseFilters(a: MatchAnswers, majors: SuggestedMajor[]): CoarseFilters;
  export function firstYearKnownUsd(): SQL;                    // moved verbatim from src/lib/matches.ts
  export function matchCandidatesQuery(db: Db, f: CoarseFilters, today: string): /* drizzle query builder */;
  export async function loadCandidates(db: Db, f: CoarseFilters, opts: { lang: Lang; today: string; cache?: Cache; cacheKeyBase?: string }): Promise<MatchCandidate[]>;
  export async function availableFields(db: Db): Promise<Set<Field>>;   // fields with a visible bachelor's
  ```
- Query: visible bachelor's programs, filtered by countries, fields, languages (`languageOfStudy in (…)`, or with `otherLanguages` also `not in ('en','ru','tr')` limited to programs a `pathways` row links from a `language`-level program), ordered Ministry-approved first then id, `limit CANDIDATE_CAP`. Second batched query for the candidates' pathways, scholarships (program, university and country-wide open ones) and city facts, joined in memory. Cache: when `cache` is given, key `${cacheKeyBase}/match-candidates/${lang}?${canonical coarse filters}` (caller builds `cacheKeyBase` from origin + `BUILD_ID` + `data_version`), stored JSON with `Cache-Control: max-age=600`.

- [ ] **Step 1: Failing tests:** `match-candidates.test.ts` › `returns visible bachelor's only, with city facts, competitiveness and pathways` (seed: program 101 has Istanbul facts and its university's `open` level; the GB engineering program has its own `very_competitive`), `country-wide scholarships are attached`, `other languages only via a language year`, `coarse filters are canonical` (order of countries doesn't change the key). `query-plans.test.ts` › `match candidates use an index` and `anywhere is capped and indexed` (empty filters: no full `SCAN programs`; `limit` = `CANDIDATE_CAP`).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (add an index in a new migration only if the plan test shows a scan). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `Match candidates: one indexed query, cached per data version`.

### Task 8: Results

**Files:**

- Create: `src/lib/match/results.ts`
- Test: `tests/unit/db/match-results.test.ts`

**Interfaces:**

- Consumes: Tasks 5–7.
- Produces:
  ```ts
  export interface UniversityInMatches {
    provider: ProviderSummary;
    count: number;
  }
  export type Relaxation =
    | { kind: 'budget'; budgetUsd: number | null; more: number }
    | { kind: 'pre_year'; more: number }
    | null;
  export interface MatchResults {
    majors: SuggestedMajor[]; // [] on the known-major path
    programs: ScoredProgram[]; // the requested page slice
    total: number;
    hasMore: boolean;
    universities: UniversityInMatches[]; // from all ranked programs, most matches first, max 6
    dropped: Record<DropReason, number>;
    relaxation: Relaxation; // only when total === 0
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
  ): Promise<MatchResults>;
  ```
- `focusField` filters the ranked list to one suggested major (the major cards). Relaxation is computed in memory on the same candidates: the next `BUDGET_STEPS` value (then null = no limit), else `preYear: 'yes'`; whichever brings back more programs.

- [ ] **Step 1: Failing tests** against the seed: `not-sure path suggests majors that have programs`, `results are ranked and paged` (page 2 continues page 1, `hasMore`), `universities list counts matches`, `focusField narrows to one major`, `the MIT case end to end` (grade 3.9, no SAT, GB, engineering → the very competitive GB program is absent and `dropped.competitive ≥ 1`), `empty results suggest the budget step that brings most back` (TR, budget 5000 → `total 0`, `relaxation.kind === 'budget'`, `more > 0`).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `Match results: majors, ranked programs, universities, empty-state hint`.

### Task 9: Step pages (works with JavaScript off)

**Files:**

- Create: `src/lib/match/cookie.ts`, `src/layouts/MatchLayout.astro`, `src/components/match/OptionCards.astro`, `src/components/match/StepForm.astro`, `src/components/match/PathIllustration.astro`, `src/pages/[lang]/match/index.astro`, `src/pages/[lang]/match/[step].astro`, `src/styles/match.css`
- Modify: `src/components/Icon.astro` (icons: book, bulb, laptop, compass, briefcase, scales, heart-hand, flask, palette, building, city, tree, globe, wallet, star, shield, people), `src/lib/cache.ts` (null policy for `/match*`), i18n ×3
- Test: `tests/unit/match/cookie.test.ts`, `tests/unit/cache.test.ts`, `tests/e2e/match.spec.ts`

**Interfaces:**

- Produces: `MATCH_COOKIE = 'clavis_match'`; `readMatchCookie(request: Request): Draft | null` (parses with `readStored`, bad cookie → null); `matchCookieHeader(draft: Draft, { secure: boolean }): string`; `clearMatchCookieHeader(): string`.
- Routes: `GET /[lang]/match` start screen (with a cookie or saved answers: "See my matches" + "Start over"); `POST /[lang]/match` with `role` (and `intent=restart` clears) → cookie → 303 `/[lang]/match/start`. `GET /[lang]/match/[step]` renders the step prefilled from the cookie (unknown step → 404; no cookie → 303 `/[lang]/match`; a step not on the draft's path → 303 to `firstMissingStep`). `POST /[lang]/match/[step]` → `applyStep`; errors → re-render 422 with an error summary linking to fields; ok → cookie → 303 to `nextStep` (or `/[lang]/match/results`). Back is a plain link to `previousStep`. Skip (optional `scores` only) posts `intent=skip`.
- The start screen and the results page use the normal `AppShell` (bottom bar shown); only step pages use `MatchLayout`.
- Budget options show the manat amount under each USD step (`getUsdTmtRate` + `formatTmt`/existing `tuitionText` helpers; no rate → USD only).
- `MatchLayout`: no bottom bar, no footer; top row = back link (44 px), progress bar (`<progress>` with visible "3 / 11" and `aria-label` "Question 3 of 11"), section label; `<main>` holds a `<form method="post">` with `<fieldset><legend><h1>` question; sticky Next on phone, card-bottom Next on desktop (~560 px centered card). Copy for parents uses `.parent` key variants where wording differs (`match.q.<step>.student|parent`).
- Styling per spec 6.1–6.4 (option card: whole card is the `label`, native input visually replaced but kept focusable; selected = `--brand` border + `--brand-soft` fill + check; max-selection shows "2 of 3 picked" and disables the rest via server-rendered `disabled` only after submit errors — client-side disabling is in Task 11). View transition names on the question block (`match-question`) and progress bar (`match-progress`) so steps slide; `prefers-reduced-motion` turns it off (base.css already gates `@view-transition`; verify).
- Start screen: mark, "Find your match", subtitle, `PathIllustration.astro` (hand-written inline SVG using `currentColor` and token-driven CSS classes, so it follows dark mode; path, hills, sun disc, small building), three check rows, two large buttons `I'm a student` / `I'm a parent` (`button name="role" value=…`). Without JS the start screen says "Your answers are kept until you close the browser" (`match.start.noJsNote`, in a `<noscript>`).

- [ ] **Step 1: Failing tests:** `cookie.test.ts` › `round-trips a draft`, `bad cookie reads as null`, `Secure only when asked`. `cache.test.ts` › `match pages are never cached`. `match.spec.ts` (phone + desktop, `javaScriptEnabled: false` project-level `test.use`): `walks the known-major path to results with JavaScript off`, `back keeps answers`, `a refresh after Next doesn't resend`, `results without answers redirects to start`, `invalid score shows an error summary linking to the field`, `parent wording` (start as parent → question 1 says "your child").
- [ ] **Step 2: Run** `pnpm test tests/unit/match/cookie.test.ts tests/unit/cache.test.ts && pnpm e2e tests/e2e/match.spec.ts` → FAIL.
- [ ] **Step 3: Implement** cookie, layout, components, routes, CSS, icons, i18n (all `match.*` keys for start, every question, options, helper texts, errors, progress; tk/ru via the `turkmen-writing` skill).
- [ ] **Step 4: Run** → PASS (results page is a stub listing nothing yet; Task 10 fills it). Run `pnpm lint && pnpm typecheck`.
- [ ] **Step 5: Commit** `Find my match: step pages that work without JavaScript`.

### Task 10: Results page and fragment

**Files:**

- Create: `src/pages/[lang]/match/results.astro`, `src/pages/[lang]/match/fragment.ts`, `src/components/match/MatchCard.astro`, `src/components/match/MajorCards.astro`, `src/components/match/UniversitiesInMatches.astro`, `src/components/match/MatchResultsBody.astro`
- Modify: `src/lib/view.ts` (reason/warning labels), i18n ×3
- Test: `tests/e2e/match.spec.ts`, `tests/unit/view.test.ts` (create if missing)

**Interfaces:**

- Consumes: `findMatchResults` (Task 8), `readMatchCookie` (Task 9).
- Produces: `reasonLabel(t, code: ReasonCode, ctx: { languages: string[]; lang: Lang }): string`, `warningLabel(t, w: Warning): string` in `view.ts`; `MatchResultsBody.astro` props `{ lang; answers: MatchAnswers; results: MatchResults; rate: UsdTmtRate | null; compact?: boolean }` (compact = Home: no majors, no universities, no empty-state hints, just cards + links).
- `GET /[lang]/match/results`: cookie → `isComplete` else 303 to `firstMissingStep`; renders title (`match.results.title.student|parent`), one-line summary + "Change answers" (link to `/[lang]/match/know`), majors (Not-sure path; each card a `<button form="focus" name="focus" value="computing">`), programs, "Show more" (`<button name="page" value="2">`), universities, empty state with the relaxation sentence, footer note, signed-out sign-in prompt. `POST /[lang]/match/results` takes only `page` and `focus` (answers still from the cookie) and renders the same page (PRG not needed: idempotent read).
- `MatchCard.astro`: reuses `ProgramCard` facts layout (badges, title, provider, facts) plus chance pill, up to 3 reason chips, the city line (only confirmed facts, joined with " · "), warnings line, Save (existing `Save.astro`/`SaveButton`). Chance pill is a `<details class="chance">` whose `<summary>` is the pill (keyboard and no-JS friendly); the panel: "Your {grade} average and SAT {sat}, compared with this program's '{level}' level." + basis + Source + Last checked; for `unknown`: "This program's admission level isn't confirmed yet." Path shown as the existing `PathSteps` total ("1 + 4 = 5 years").
- `POST /[lang]/match/fragment` (JSON `{ answers, limit }`, Zod-validated, `limit ≤ HOME_MATCHES`): returns `MatchResultsBody compact` HTML, `X-Robots-Tag: noindex`, `Cache-Control: no-store`. Used by Task 11's Home island.

- [ ] **Step 1: Failing tests:** `view.test.ts` › `reason and warning labels exist in every language`. `match.spec.ts`: `not-sure path shows Majors for you and ranked programs with reasons`, `the chance pill explains itself` (open details → text contains the grade), `a weak profile never sees the very competitive demo program`, `show more and major focus work without JavaScript`, `empty state suggests a bigger budget`, axe check on results (reuse the m8 a11y helper).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `Find my match: results page with majors, chances and reasons`.

### Task 11: Device memory island and Home

**Files:**

- Create: `src/islands/MatchMemory.tsx`, `src/islands/HomeMatches.tsx`
- Modify: `src/pages/[lang]/match/*.astro` (mount `MatchMemory client:idle` with the current draft as a prop), `src/pages/[lang]/index.astro` (replace the quiz section), i18n ×3
- Delete: `src/islands/QuickQuestions.tsx`, `src/styles/quick-questions.css` (move any shared checkbox/radio styles still used elsewhere into `base.css` first — grep before deleting), `src/pages/[lang]/matches.astro`, `src/components/MatchesList.astro`, `src/lib/matches.ts`, `tests/unit/db/matches.test.ts`; remove the `/matches` branch in `cache.ts` and `matches` imports in `query-plans.test.ts`
- Test: `tests/e2e/match.spec.ts`, `tests/e2e/m3.spec.ts` (replace quick-question tests), `tests/unit/account-client.test.ts` (create)

**Interfaces:**

- `MatchMemory` props `{ lang: Lang; draft: Draft | null; startPath: string }`: on a step/results page writes `draft` to localStorage (`writeAnswers`) and, when signed in (`GET /api/me`), to the profile (`PUT /api/me`, debounced to results page only). On the start screen with no cookie but stored answers (localStorage, else profile): renders "See my matches" as a form that POSTs the stored draft to `POST /[lang]/match` with `intent=restore` (server validates with `draftSchema`, sets the cookie, 303 to results or `firstMissingStep`). Also adds client-side "max picks" disabling on multi-select steps.
- `HomeMatches` props `{ lang; fragmentPath; startPath; strings }`: reads stored answers; none → renders nothing (the server-rendered CTA card stays); complete answers → POSTs to the fragment with `limit: HOME_MATCHES` and shows the HTML plus "See all your matches" (restore form) and "Change answers".
- Home section (server-rendered, no JS needed): card with "Find your match", one line (`match.home.lead`), primary link "Start" → `/[lang]/match`; `HomeMatches client:visible` below it. Keep Home's JS within the existing budget (check `pnpm build` output against the previous QuickQuestions size; HomeMatches must be smaller).

- [ ] **Step 1: Failing tests:** `account-client.test.ts` › `storage that throws is ignored` (stub `localStorage.getItem` to throw → `readAnswers()` null, `writeAnswers` doesn't throw), `old v1 answers are read as a draft`. `match.spec.ts` (JS on): `returning visitor gets See my matches and prefilled steps`, `Home shows the top 3 after answering`, `signed in: answers reach the profile` (reuse m3 sign-in helper), `Telegram Back goes to the previous question` (open `/tg` stub flow from `m6.spec.ts`, call the back handler, expect previous step URL).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**, delete the old quiz files, fix every import (`pnpm typecheck`).
- [ ] **Step 4: Run** `pnpm test && pnpm e2e` → PASS. **Commit** `Home links to Find my match; device memory; old quick questions removed`.

### Task 12: Docs, privacy, review, cleanup

**Files:**

- Modify: `src/pages/[lang]/privacy.astro` + i18n (one line: tests and grade average are kept in a session cookie during the questions, on this device, and in the account after sign-in, only to rank matches; deleting the account removes them), `SPEC.md` (replace "Quick questions (no account)" with a short "Find my match" section summarising routes, questions, matching rules and new data; update the Home, University and Program screen lines and M3's "quick questions + Matches for you" mention), `docs/manual-checks.md` (add: walk the flow in the Telegram Mini App; check tk/ru copy with Eziz)
- Delete: `docs/superpowers/specs/2026-12-15-match-flow-design.md` and `docs/superpowers/specs/match-mockups/` (Eziz asked to remove the design doc when finished)

- [ ] **Step 1:** Write the Privacy and SPEC.md changes.
- [ ] **Step 2: Visual check.** Run `pnpm dev`, capture phone (390×844) and desktop (1440×900) screenshots of the start screen, one single-choice step, the scores step, results (light and dark) with the existing `scratchpad/shots.mjs` approach. Ask Gemini for a read-only UX review in one batched call (`agy -p … --model gemini-4-neon-medium --effort low --mode plan`, ≤ 8 bullets, pointing at the screenshot paths). Fix what holds up against the spec and the Global Constraints; ignore suggestions that add data we don't store.
- [ ] **Step 3: Full verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm e2e` → all pass; `pnpm build` → Home JS not larger than before.
- [ ] **Step 4:** Delete the design doc and mockups. **Commit** `Find my match: privacy line, SPEC.md, remove the design doc`.
