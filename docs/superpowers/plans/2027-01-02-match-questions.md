# Match Questions Implementation Plan

**Goal:** Better major suggestions on the not-sure path, and answers that all count.

**Architecture:** A new pure module holds the activities and their weights; `suggestMajors` adds
normalised subject points. The two activity screens are ordinary steps of the existing form flow.

**Spec:** `docs/superpowers/specs/2027-01-02-match-questions-design.md`

## Review Focus

- Old saved answers with `work` and no `activities` still reach results.
- All "No": no major is suggested by activities alone; the results page still loads.
- A cookie with every activity answered stays under 4 KB.
- Posted activity values that don't exist are refused (422), never stored.
- A tie for third place isn't cut by list order.

## Tasks

- [x] **1. Logic** (`src/lib/match/{activities,draft,answers,interests,questions,tuning,score,candidates,results}.ts`,
      `src/lib/ai/{facts,request}.ts`, unit tests): data shape, steps, major points, ranking fixes.
- [x] **2. Screens** (`src/components/match/ActivityRows.astro`, `MajorCards.astro`, the step page,
      `match.css`, `tests/e2e/match.spec.ts`).
- [x] **3. Words** (`src/i18n/{tk,ru,en}.json`), `SPEC.md`, `docs/manual-checks.md`.
- [x] **4. Checks:** `pnpm lint`, `pnpm typecheck`, `pnpm test`, match e2e, a look at phone size.
