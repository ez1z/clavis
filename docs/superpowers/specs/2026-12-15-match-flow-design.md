# Find my match: personal match flow (design)

Date: 2026-12-15 · Status: draft for Eziz's approval · Replaces the four "quick questions" on Home (SPEC.md › Quick questions).

## 1. Why

The current "Matches for you" is four questions in a fold-out panel on Home (countries, field, budget, English test). Eziz finds it too generic and not personal: four answers can't find the programs a student actually needs, every answer is a hard filter, results are up to 6 bachelor's programs with no ranking and no reason, and nothing stops a weak student from being shown a top-ranked, very competitive program ("we don't want to match a student who's not good academically to MIT CS").

The goal is a short, personal question flow on its own page that:

- helps students who **know** their major and students who **don't** (we suggest majors);
- ranks the best programs for this student, and shows the universities they belong to;
- says **why** each result fits, using only checked facts;
- labels each result **Good chance** or **Ambitious** from the student's grades and tests against the program's competitiveness, and hides very competitive programs for weak profiles.

This is step 1 of 2. Step 2, an **AI review** of the results (not a chat), is a separate project after this one. The answers and the scoring output are shaped so an AI can read them later (section 11).

## 2. Goals, non-goals, anti-goals

**Goals**

- One question per screen, about 3 minutes, works on phone, desktop and in the Telegram Mini App, in tk / ru / en.
- Results: "Majors for you" (only on the _Not sure_ path), "Best programs for you" (ranked, with reasons and chance label), "Universities in your matches".
- Our own deterministic, unit-tested matching function.
- New data the matching needs: city facts (size, climate, safety, student/social life, Turkmen students), competitiveness per university/program, and minimum grades / test scores per program.

**Non-goals (this project)**

- The AI review (next project), any chat.
- Career or salary data, rankings by subject, a climate question (climate is shown, not asked).
- Scholarship-only matching: scholarships appear on program results, they are not a results section of their own.

**Anti-goals (a failure even if it works)**

- Showing an estimate as a fact: a missing cost, safety level or competitiveness shows as "not confirmed", never a guess.
- Reasons or chips that don't come from our data (the Gemini mockup invented "Strong career rate" and "Student dorms"; those must never appear).
- A weak profile seeing very competitive programs as matches.
- Feeling like a form again: long scrolling page, dropdowns everywhere, jargon.
- Asking for or storing personal data beyond the answers (no name, age, phone; grades only as an average).

## 3. Constraints (from CLAUDE.md / SPEC.md)

- Astro + React islands on Cloudflare Workers, D1 + Drizzle, KV, plain CSS with tokens from `src/styles/tokens.css` (no raw hex in components), every string in `src/i18n` (`tk.json`, `ru.json`, `en.json` together).
- Pages work with JavaScript off. Islands only where needed, `client:visible` preferred. Home island JS budget is tight (we hit it before), so the flow must not add weight to Home.
- Every D1 query on a public page uses an index; all API input validated with Zod; writes rate-limited.
- Real HTML controls (`button`, `a`, `input` + `label`), visible focus, 44 px touch targets, 4.5:1 contrast, `flex-shrink: 0` on fixed-height controls.
- Every public fact shows Last checked and Source. Unknown is shown as unknown.
- Show total years of a path (pre-year + bachelor's) as a fact; no advice about reporting study years.
- No trackers, ads or third-party scripts.

## 4. Approaches considered

|                | Approach                                                                                                                                                                                                           | Trade-offs                                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A (chosen)** | **Own page** `/[lang]/match`: one question per screen, full screen on phone, centered ~560 px card on desktop; results on their own page. Server-rendered steps, a React island adds transitions and local saving. | Works with JS off (each step is a plain form); browser/Telegram Back goes to the previous question; deep-linkable from the bot; Home stays light. More routes to build. |
| B              | Full-screen dialog on Home (React island).                                                                                                                                                                         | Most app-like, but Back closes it and loses progress, needs a separate no-JS fallback, adds a heavy island to Home.                                                     |
| C              | All questions on one scrolling page.                                                                                                                                                                               | Simplest, but it is today's form made longer: the "generic" feel Eziz wants to leave.                                                                                   |

Eziz picked **A**. For competitiveness, Eziz picked **B** of three (A: published minimums only, fails the MIT case; C: rankings decide automatically, an estimate that is often wrong): an admin sets a competitiveness level with a source; rankings only pre-fill a suggestion in the admin form.

## 5. The flow

### 5.1 Routes

- `/[lang]/match`: start screen.
- `/[lang]/match/[step]`: one question (step slugs below, e.g. `/tk/match/budget`).
- `/[lang]/match/results`: results.
- Home keeps a "Matches for you" card: with no answers, a call-to-action card linking to `/[lang]/match`; with saved answers, the top 3 programs plus "See all your matches" and "Change answers". The old fold-out quiz panel is removed.
- The Telegram Mini App (`/tg`) and the bot link to `/[lang]/match`.

### 5.2 Start screen

Sun-disc mark, headline "Find your match", subtitle "About 3 minutes. Your answers stay on this phone." (on desktop: "on this device"), the path-to-university illustration, three check rows (Universities, programs and majors · Ranked for you, with reasons · Only checked facts), then **two large buttons: "I'm a student" / "I'm a parent"**. This answers _who is filling it in_, so there is no separate question for it.

Returning visitor with saved answers: the start screen shows "See my matches" (primary) and "Start over"; each step is prefilled from the saved answers.

### 5.3 Questions

Known-major path: 11 screens after the start; Not-sure path: 12. "Optional" steps have a Skip link; the others need an answer (with a neutral option such as "Not sure" / "Doesn't matter" always available, so nobody is stuck).

| #   | Slug          | Question (student wording; parent wording uses "your child")     | Control                                                                                  | Answers                                                                                                                                                                                                                                                                                                         | Effect on matching                                                                                                                                                                                |
| --- | ------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `start`       | When do you want to start studying?                              | radio cards                                                                              | This year (autumn) / Next year / Not sure                                                                                                                                                                                                                                                                       | Filters out programs whose next intake for that year has a passed deadline; "Not sure" filters nothing                                                                                            |
| 2   | `know`        | Do you know what you want to study?                              | radio cards                                                                              | Yes, I know my major / Not sure yet                                                                                                                                                                                                                                                                             | Fork to 2a or 2b + 2c                                                                                                                                                                             |
| 2a  | `majors`      | Which majors?                                                    | checkbox cards with icons, up to 3                                                       | the 10 `FIELDS`                                                                                                                                                                                                                                                                                                 | Field filter                                                                                                                                                                                      |
| 2b  | `subjects`    | Which school subjects do you enjoy most?                         | checkbox chips, up to 3                                                                  | maths, physics, chemistry, biology, computers/IT, languages, literature, history/society, art/design, economics                                                                                                                                                                                                 | Suggests majors (5.5)                                                                                                                                                                             |
| 2c  | `work`        | What kind of work do you picture yourself doing?                 | checkbox cards, up to 2                                                                  | Build and fix things / Help and care for people / Numbers, money and business / Create and design / Solve problems with computers / Argue, advise and protect rights / Teach and explain / Research and discover                                                                                                | Suggests majors (5.5)                                                                                                                                                                             |
| 3   | `countries`   | Where would you like to study?                                   | checkbox chips + an "Anywhere: show me the best" chip that clears the others             | browsable countries (those with published programs)                                                                                                                                                                                                                                                             | Country filter, or none                                                                                                                                                                           |
| 4   | `place`       | What kind of place would you like to live in?                    | radio cards                                                                              | Big city / Smaller, quieter city / Doesn't matter                                                                                                                                                                                                                                                               | Soft score on city size                                                                                                                                                                           |
| 5   | `language`    | Which language would you study in?                               | checkbox cards                                                                           | English / Russian / Turkish / Another language after a language year / Any                                                                                                                                                                                                                                      | Filter on `programs.language_of_study` (ISO 639-1: `en`, `ru`, `tr`); the 4th option admits bachelor's programs in any other language that a `pathways` row links from a `language`-level program |
| 6   | `results`     | Your tests and school grades                                     | toggle rows (each a real checkbox) revealing a score field; a number field for the grade | IELTS (0–9, 0.5 steps), TOEFL iBT (0–120), Duolingo (10–160), SAT (400–1600); school grade average out of 5 (2.0–5.0, one decimal, decimal keyboard, no stepper), with "I haven't finished school; this is my current average" hint. If no English test: "How's your English?" Beginner / Basic / Good / Fluent | Requirement checks + chance label (5.4). Optional (Skip)                                                                                                                                          |
| 7   | `preyear`     | Would you do a foundation or language year first if it's needed? | radio cards                                                                              | Yes / Only if there's no other way / I'd prefer direct entry                                                                                                                                                                                                                                                    | Which paths are offered (5.4)                                                                                                                                                                     |
| 8   | `budget`      | How much can the family pay per year, everything included?       | radio cards                                                                              | Up to $5,000 / $10,000 / $15,000 / $25,000 / More than $25,000 / Not sure; each shows the manat amount under it (existing USD→TMT rate)                                                                                                                                                                         | First-year cost check (tuition + living + visa, as today)                                                                                                                                         |
| 9   | `scholarship` | Do you need a scholarship?                                       | radio cards                                                                              | Only with full funding / Partial funding would help / No                                                                                                                                                                                                                                                        | Scholarship filter / score                                                                                                                                                                        |
| 10  | `priorities`  | What matters most to you? Pick 2                                 | checkbox cards, exactly up to 2                                                          | Lowest cost / Ministry-approved / Higher ranking / Shortest path / Scholarship chance / Safety / Other Turkmen students there                                                                                                                                                                                   | Weights in the score (5.4)                                                                                                                                                                        |

Step order is fixed as above (2a or 2b → 2c sits between 2 and 3). The progress bar shows "n / total" for the path the student is on.

### 5.4 Matching (our function)

A pure module, `src/lib/match/` (no DB access inside the scoring), with unit tests. Two parts: **candidates** (a D1 query) and **scoring** (in memory).

**Candidates query.** Published programs, filtered by countries, fields (chosen, or the 3 suggested on the Not-sure path), levels (bachelor's, plus foundation / language programs when the pre-year answer allows) and language, joined to university/college, city facts, country visa fee and scholarships linked to the program. Uses the existing indexes (`programs_published_level_idx`, `programs_field_idx`); add an index if a new filter needs one. Cached in KV keyed by `data_version` + the canonical coarse filters (not by grades, budget or priorities, which never reach the cache key).

**Hard exclusions** (a program is dropped; the count of dropped programs per reason is kept for the empty state and for the AI later):

1. Confirmed first-year cost above the budget (same rule as today's `firstYearKnownUsd`). A program whose tuition is not confirmed stays in, ranked last within its tier, with "Cost not confirmed".
2. A confirmed minimum the student doesn't meet: IELTS / TOEFL / Duolingo / SAT minimum, or school grade minimum. Missing minimum = no exclusion. TOEFL and Duolingo scores are compared with an IELTS-only requirement using the test makers' official concordance tables (stored as a constant with its source). If the student fails the English minimum but the pre-year answer allows it and a `pathways` row links a foundation/language program to it (`to_program_id` = this program), the program is shown **through that path** instead (card shows the total years, e.g. "1 + 4 = 5 years").
3. "Prefer direct entry" and the program needs a pre-year (`preYearRequired = 'yes'`): excluded. "Only if there's no other way": kept, but ranked below direct-entry results.
4. "Only with full funding" and no full scholarship open to Turkmen students is linked to the program (`scholarship_programs`), its university (`scholarship_universities`) or its country (`scholarships.country_code` with no program/university links): excluded.
5. Start "This year" and the program's `application_deadline` is confirmed and already passed: excluded. "Next year" / "Not sure": nothing excluded (the deadline is shown as a warning when it is within 30 days).
6. **Competitiveness** (the MIT rule), using the student's academic band:

| Student band | How it's set               |
| ------------ | -------------------------- |
| Strong       | grade ≥ 4.6, or SAT ≥ 1350 |
| Solid        | grade ≥ 4.0, or SAT ≥ 1100 |
| Basic        | below both                 |
| Unknown      | no grade and no SAT        |

| Program competitiveness | Strong                                   | Solid        | Basic        | Unknown     |
| ----------------------- | ---------------------------------------- | ------------ | ------------ | ----------- |
| Open                    | Good chance                              | Good chance  | Good chance  | Good chance |
| Competitive             | Good chance                              | Good chance  | Ambitious    | Ambitious   |
| Very competitive        | Ambitious                                | **excluded** | **excluded** | Ambitious   |
| Not set                 | "Chance not confirmed" (no label colour) | same         | same         | same        |

Thresholds are named constants in one file so they can be tuned without touching logic (Section 10 marks them as my call).

**Soft score** (ranks what's left). Each factor gives 0–1; the student's two priorities count ×3, the rest ×1; a factor with unknown data counts 0 (never a guess):

- cost: cheaper confirmed first-year cost relative to budget;
- Ministry-approved: 1 if `ministry_status = 'approved'`;
- ranking: best of QS / THE / ARWU / Moscow, normalised;
- shortest path: fewer total years;
- scholarship chance: a linked scholarship open to Turkmen students (full > partial);
- safety: lower concern = 1, medium = 0.5;
- Turkmen students: many = 1, some = 0.5;
- place: city size matches the answer = 1 ("Doesn't matter" = no factor);
- chance: Good chance > Ambitious > not confirmed (always applied, ×1);
- field fit (Not-sure path only): weight of the suggested major (5.5).

Ties: Ministry-approved first, then earlier deadline, then name.

**Output per program:** `{ programId, score, chance, path, reasons[], warnings[] }`.

- `reasons`: up to 3 chips, picked from facts that match the answers, in the order of the student's priorities: "Fits your budget", "No pre-year", "Taught in English" (or the chosen language), "Ministry-approved" (shown as the badge, not a chip), "Scholarship available", "Meets the IELTS 6.0 minimum", "Big city", "Many Turkmen students".
- `warnings`: "Cost not confirmed", "Chance not confirmed", "Needs a foundation year first", "Deadline in 12 days".

### 5.5 Suggesting majors (Not-sure path)

A static, reviewed table in code, `src/lib/match/interests.ts`: each subject (2b) and each kind of work (2c) gives points to fields (e.g. maths → computing 2, engineering 2, business 1, sciences 1; "Help and care for people" → medicine 3, education 1, social sciences 1). Top 3 fields by points become "Majors for you"; each shows a one-line reason built from the answers that contributed most ("You enjoy maths and computers"). Ties broken by the order in `FIELDS`. Fields with no published programs in the candidates are skipped (we never suggest a major we can't show). The table and reason strings are content: I write the first version in en/ru/tk, Eziz reviews (Turkmen especially).

### 5.6 Results page

Phone, top to bottom (desktop: same in the 560 px column, then wider for the program grid, see 6.4):

1. Title "Your matches" (parent: "Matches for your child"), a one-line summary of the answers ("Computing · Russia, Turkey · up to $10,000 · IELTS 6.5") and "Change answers".
2. **Majors for you** (Not-sure path only): 3 sage cards with icon, field name, one-line reason; tapping a card filters the program list to that field. Because answers never go in the URL, this and "Show more" are **form buttons** that re-post the answers with `focus_field` / `page`, not links (works without JS).
3. **Best programs for you**: program cards ranked by score, 10 at first, then "Show more" (a form button, see above). Each card: Ministry badge, chance pill (Good chance: solid brand; Ambitious: accent outline; Chance not confirmed: muted outline), program name, university and city/country, up to 3 reason chips (check icon), city line from facts that exist ("Big city · Mild climate · Many Turkmen students"; a missing fact is just left out of this line), first-year cost or "Cost not confirmed", save heart, link to the program page. The chance pill is a `button` opening a small explanation: "Your 4.6 average and SAT 1280, compared with this program's 'Very competitive' level. Source: … · Last checked …".
4. **Universities in your matches**: compact list of the universities of the shown programs with the number of matching programs each ("Demo University 1 · 3 programs"), linking to the university page.
5. Empty state (no programs left): what removed most results, with the one change that would bring the most back ("12 more programs if the budget is up to $15,000"), using the drop counts from 5.4.
6. Footer note: "Ranked from checked facts. Last data update …". Signed out: "Sign in to keep these answers on every device" (existing sign-in sheet).

The results page is account-like (personal), so it is **not** page-cached; only the candidates query is (5.4).

### 5.7 Answers: storage and shape

Stored in `localStorage` (`clavis.quiz`, wrapped in try/catch as today) and copied to `profiles.quiz` on sign-in, exactly like today. New shape, versioned:

```ts
interface QuizAnswersV2 {
  version: 2;
  role: 'student' | 'parent';
  start: 'this_year' | 'next_year' | 'unsure';
  knowsMajor: boolean;
  fields: Field[]; // 2a, max 3
  subjects: Subject[]; // 2b, max 3
  work: WorkKind[]; // 2c, max 2
  countries: string[] | 'any';
  place: 'big' | 'small' | 'any';
  languages: ('en' | 'ru' | 'tr' | 'other_after_year' | 'any')[];
  tests: { ielts?: number; toefl?: number; duolingo?: number; sat?: number };
  englishLevel: 'beginner' | 'basic' | 'good' | 'fluent' | null; // only if no English test
  grade5: number | null; // 2.0–5.0
  preYear: 'yes' | 'if_needed' | 'direct';
  budgetUsd: number | null; // null = not sure / more than the top step
  scholarship: 'full_only' | 'partial_ok' | 'no';
  priorities: Priority[]; // max 2
}
```

- Zod schema in `src/lib/account.ts` replaces `quizSchema`; `PUT /api/me` accepts v2 and still accepts v1 (converted).
- v1 answers (localStorage or profile) are converted on read: countries, field → `fields`, budget, IELTS → `tests.ielts`; the rest left empty, so the returning student lands on the start screen with those steps prefilled.
- Answers travel to the server as a POST body (form fields without JS, JSON with JS), **never in the URL**, because they include grades.

### 5.8 Without JavaScript

Each step is a `<form method="post">` to the next step's URL carrying the previous answers as hidden fields; Back is a link to the previous step (answers carried the same way). Results render from the posted answers. Nothing is saved on the device without JS (there is no device storage), and the page says so on the start screen. Server validates every POST with the v2 Zod schema (partial for in-between steps). Rate-limit: these POSTs are reads, not writes, so no rate limit beyond the platform's; `PUT /api/me` keeps its existing limit.

### 5.9 With JavaScript (island)

One island, `MatchFlow.tsx`, mounted on the step pages (`client:load` there; the page is the flow). It intercepts Next/Back, keeps answers in state and `localStorage` after every step, updates the URL with `history.pushState` (so browser Back works), and animates between steps (6.3). In the Telegram Mini App it shows Telegram's BackButton and maps it to the previous step; Next stays an in-page button (same as the web). Results are fetched as an HTML fragment (POST), like today's `/[lang]/matches`, which this project replaces.

## 6. Design

Mockups (approved look, Gemini, for reference only, not assets): start, the "Do you know what to study?" step, tests and grades, results, in `docs/superpowers/specs/match-mockups/` (1-start, 2-know-major, 3-tests-grades, 4-results). Eziz approved the look plus these changes: two start buttons instead of Start + "I am a parent" link; number field instead of a stepper for the grade; only data-backed chips; keep our existing 5-tab bottom bar (no "Matches" tab); the chance pill explains itself on tap; desktop as a centered card.

### 6.1 Step screen anatomy (phone)

```
┌───────────────────────────────┐
│ ←  ▬▬▬▬▬▬▬───────────   3 / 11 │  back link · progress bar · count
│                               │
│ What to study ●               │  section label (muted, accent dot)
│ Do you know what you          │  question: h1, large, ink
│ want to study?                │
│                               │
│ ┌───────────────────────────┐ │
│ │ 📖 Yes, I know my major  ○ │ │  option card = label wrapping a radio
│ │    Pick up to 3           │ │
│ └───────────────────────────┘ │
│ ┌───────────────────────────┐ │
│ │ 💡 Not sure yet          ✔ │ │  selected: brand border, brand-soft fill
│ │    We'll suggest majors…  │ │
│ └───────────────────────────┘ │
│                               │
│ [            Next           ] │  sticky bottom, primary, full width
│             Skip              │  only on optional steps
└───────────────────────────────┘
```

- The bottom tab bar is hidden on step pages (focus on the question); it shows on start and results.
- Option cards: whole card is the `label`; the native radio/checkbox stays in the DOM (visually replaced by the circle/check), `fieldset` + `legend` = the question. Min height 64 px. Max-selection steps show "2 of 3 picked" and disable the rest when full (with the reason announced).
- Icons: existing `Icon.astro` line icons; add the few missing (book, bulb, laptop, compass, briefcase, scales, heart-hand, flask, palette, building).

### 6.2 Tokens and type

Only existing tokens: `--surface` background, `--surface-raised` cards, `--brand` primary/selected, `--brand-soft` selected fill and major cards, `--accent` for the section dot and the Ambitious outline, `--ink` / `--ink-muted` text, radii `--radius-card` / `--radius-button` / `--radius-badge`. Dark theme comes from the same tokens. If a new token is needed (e.g. progress track), add it to `tokens.css` with its dark value.

### 6.3 Motion

Step change: the question block slides 24 px and fades (≈200 ms) forward/back, using the site's view transitions; progress bar width animates. `prefers-reduced-motion`: no slide, instant swap. After a step change, focus moves to the question heading and the count ("Question 4 of 11") is announced.

### 6.4 Desktop

Step pages: a centered card ~560 px wide on the surface background, same anatomy, Next at the card's bottom (not sticky). Results: summary and majors row (3 cards in a row, no horizontal scroll) in a ~960 px column, programs in a 2-column grid, universities list below.

### 6.5 Home

The "Matches for you" section becomes: no answers → a card with the headline "Find your match", one line, and a primary link "Start" to `/[lang]/match` (no island needed); with answers → the island fetches the top 3 programs (same card component as results) plus "See all your matches" / "Change answers". The current `QuickQuestions` island and `quick-questions.css` are removed or reduced to this.

## 7. New data

Every new fact is optional and shows "not confirmed" (or is left out of the city line) when empty. Every fact has a Source URL and Last checked.

### 7.1 City facts

New table `city_facts` (keyed by `country_code` + `city`, spelled as in `universities.city`; separate from `city_costs` so a city can have facts without a confirmed living cost):

| Column             | Values                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| `size`             | `big` / `city` / `small_town` (big ≥ 1 million people, small town < 100,000)                       |
| `climate`          | `cold_winters` / `mild` / `hot`                                                                    |
| `safety`           | `lower_concern` / `medium` / `higher_concern` (from a named source such as official travel advice) |
| `student_life`     | `lively` / `some` / `quiet`                                                                        |
| `turkmen_students` | `many` / `some` / `few`                                                                            |

Each value column has its own `<col>_source_url` and `<col>_last_checked`; a value without both is not shown (same rule as `universities.living_cost_*`). "Big city" vs "Smaller, quieter city" (question 4) maps to `big` vs `city` + `small_town`.

Shown on: university page summary (new "The city" box), program cards on results, and as "Safety not confirmed" etc. on the university page when empty.

### 7.2 Competitiveness

- `universities.competitiveness` (`open` / `competitive` / `very_competitive`, nullable) with `competitiveness_basis` (short text, e.g. "Acceptance rate 7%"), `competitiveness_source_url`, `competitiveness_last_checked`.
- Same four columns on `programs`, nullable; a program's own value overrides its university's (a selective medicine program at an open university).
- Admin form: when empty, shows a **suggestion** from rankings (any ranking ≤ 100 → very competitive, ≤ 500 → competitive, else open) labelled "Suggested from rankings, check before saving". It is never saved without the admin pressing Save, and the basis/source fields are required to save a value.
- Public: shown on the university page summary ("Admission: Very competitive · Acceptance rate 7%"), with source.

### 7.3 Program minimums

Extend `ProgramRequirements` (JSON) with numeric, nullable `toeflMin`, `duolingoMin`, `satMin`, `gradeMin5` (out of 5). Existing `otherTests` entries named TOEFL / Duolingo / SAT are migrated into the new fields by the migration; other tests stay in `otherTests`. Program page "Requirements" shows them.

### 7.4 Admin, import, docs

- `admin/cities.astro` gains the city-facts form; university and program forms gain competitiveness and the new minimums.
- `docs/data-format.md` and `docs/records.schema.json` (the AI-friendly JSON import) describe the new fields; the importer accepts them.
- Demo seed: fill the new facts on part of the demo records and leave some empty, so both "known" and "not confirmed" states are visible.
- Migration `0014_match_data.sql` (next number).

## 8. Privacy and SPEC.md

- Privacy page: one added line: test scores and school grade average are stored on the device, and in the account after sign-in, only to rank matches; deleting the account removes them (already true: `profiles` cascades).
- SPEC.md: replace "Quick questions (no account)" with a short "Find my match" section pointing to this design; update the Home screen line ("Matches for you" card) and the program/university page lines (The city box, Admission line, new minimums).

## 9. Testing

- Unit (Vitest): candidate filters; every hard exclusion; the competitiveness table including **a Basic and a Solid profile never seeing a very competitive program**; soft score ordering by priorities; unknown data counts as zero; concordance conversion; major suggestions (ties, skipping fields without programs); v1 → v2 conversion; Zod schemas; reasons only from facts.
- E2E (Playwright): full flow on phone and desktop on both paths; **with JavaScript off** to results; Back keeps answers; returning visitor prefill; Home card states; results empty state; chance-pill explanation; Telegram BackButton stub in `/tg`; a11y checks on step and results pages; tk/ru/en strings present (no missing keys).
- Existing `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm e2e` green.

## 10. My calls (Eziz can change any of these)

- Step order, wording and answer options in 5.3 (final tk/ru text reviewed by Eziz).
- Academic bands (grade 4.6 / 4.0, SAT 1350 / 1100) and the ranking thresholds for the admin suggestion (100 / 500).
- Priority weight ×3, results page size 10, Home shows top 3.
- City size thresholds (1 million / 100,000).
- Hiding the bottom tab bar on step pages.
- Budget steps reuse today's `BUDGETS` plus "More than $25,000".
- The subjects and kinds-of-work lists in 2b / 2c and the first version of the subject → major table.

## 11. Ready for the AI review (next project, not built now)

The scoring returns a plain object per program (score, chance, path, reasons, warnings) plus the drop counts. The AI review will receive the answers and the top results as data and write a short note (strongest option, what to watch out for, what's unconfirmed), using only our records. Nothing in this project calls an AI.

## 12. Left to the builder

File and component names beyond those named here, exact CSS, how the island and server share validation code, the KV key format, query shape and any extra index, how step pages share a layout, test file layout, migration details.
