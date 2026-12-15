# AI reviews: Find my match, university and program pages, tracker

Date: 2026-12-16 · Branch: `match-flow` (or a new branch off it) · Status: approved approach, design for review

## Why

Students and parents get ranked matches and detailed records, but have to put the pieces together themselves: what fits, what is missing, what to do first. A short written review in their own language, built only from Clavis's checked facts, closes that gap. `SPEC.md` already names "an AI review of the results" as a later project; this is it.

## Goals

1. **Find my match review.** On the results page, one tap writes a short personal review of the top matches: why they fit, what to watch, what to do next.
2. **University and program button.** One tap on a university or program page writes:
   - **"Does this fit me?"** when the device or account has Find my match answers, comparing that record with the answers;
   - **a plain summary** otherwise (who it suits, total cost and years, what to watch), the same for everyone.
3. **Tracker "What should I do next?"** One tap on a tracked item writes a short plan from its deadline, stage and open tasks.
4. Every new visual (buttons, answer card, loading, error, limit-reached, tracker box, match review section) is first designed with Gemini through the `google-models` skill, then built with tokens.

## Non-goals

- No chat, no follow-up questions, no free-text input to the AI (Eziz: not on the Google free plan yet).
- AI never ranks, filters or changes scores. Ranking stays in `src/lib/match/score.ts`.
- No AI in Discussions or admin in this project (listed as later ideas below).
- No paid plan, no AI Gateway, no pre-generated summaries.

## Anti-goals (a failure even if it works)

- Any fact, number or claim not present in the data we sent (an "estimate").
- Advice about how to report study years to authorities.
- Promising admission, recommending agents, or naming outside services.
- Going over a free limit: Gemini free tier, D1, KV, Workers requests.
- Gemini text reaching the page as HTML or markdown.
- Personal data (name, email, Telegram id) sent to Google.

## Constraints

- Free Workers plan; `workers.dev` (the Cache API does nothing there); KV writes ~1,000/day, so **no KV writes** for AI.
- Gemini API with a free key (`GEMINI_API_KEY`, Wrangler secret; `.dev.vars` locally). Google may use free-tier requests to improve its products: the privacy page says so in all three languages, and requests carry only answers and record facts.
- Pages work with JavaScript off. Real buttons, 44 px targets, visible focus, tokens only, every string in `tk.json`, `ru.json`, `en.json`.
- No real Google calls in tests or local dev without Eziz's key; tests use a fake.

## Approaches considered

1. **Worker calls Gemini directly; answers saved in D1; our own limits.** Chosen. Fewest moving parts, all in code and tested, D1 already present.
2. Same through Cloudflare AI Gateway. Its cache needs byte-identical requests, personal reviews still need our per-user limits, and it is set up by hand in the dashboard. Adds a part without removing one; could be added later for its usage dashboard.
3. Pre-generate plain summaries (admin action or cron). Spends quota on records nobody opens; free cron allows ~50 outside calls per run. Dropped.

## Design

### Module `src/lib/ai/`

- `gemini.ts`: one `generate(env, request)` that POSTs to the Gemini `generateContent` endpoint with `x-goog-api-key`, `responseMimeType: application/json` and a response schema; 15 s timeout through `AbortController`; no retries. Model from var `GEMINI_MODEL` (a Flash-Lite class model by default; the builder picks the current free one). When `GEMINI_FAKE=1` and the site is localhost (same guard as `DEV_MAILBOX`), returns canned answers so dev and e2e need no key. No key and no fake: AI is off and buttons are not shown.
- `facts.ts`: builders that turn a program, a university, match results or a tracker item into a compact facts JSON in the reader's language. Unknowns are explicit (`null` → "not confirmed"), totals and days-left are computed by us, never asked of the model.
- `prompts.ts`: one fixed system prompt per kind (`match_review`, `record_fit`, `record_summary`, `tracker_next`) with the rules: use only the given facts; say "not confirmed" for unknowns; no admission promises; no agents or outside services; nothing about how study years are reported to authorities; write in the given language (with a short Turkmen and Russian style note); short.
- `answer.ts`: Zod schema of the reply, `{ summary: string, points: string[] ≤4, warnings: string[] ≤3, next: string[] ≤3 }` (each string length-capped), and the **number guard**: every number in a line must appear in the facts JSON (after normalising `6,5`/`6.5`, thousands separators); a line that fails is dropped; if `summary` fails, the whole answer is rejected and the page shows the "couldn't write this" state.
- Output is rendered as plain text in our own component; never `set:html`.

### Saved answers and limits (D1, migration `0015_ai.sql`)

- `ai_answers (key TEXT PRIMARY KEY, kind, lang, body JSON, created_at)`. `key` = SHA-256 of `kind + lang + model + prompt version + facts JSON`. Facts include `data_version`, so admin edits make new keys. Same input → saved answer, no Gemini call. Personal kinds are saved the same way (no user id stored); rows older than 7 days (personal) or 30 days (summaries) are deleted by the existing daily cron.
- `ai_usage (day TEXT, subject TEXT, count INTEGER, PRIMARY KEY(day, subject))`. Subjects: `global`, `user:<id>`, `ip:<sha256(ip + day)>`. Checked and incremented only on a real Gemini call (saved answers are free).
  - Global daily cap `AI_DAILY_CAP` (var), set below the model's free daily request limit; at the cap, buttons show "AI reviews are resting until tomorrow".
  - Per signed-in user `AI_USER_DAILY` (default 15); per signed-out IP `AI_IP_DAILY` (default 5).
- A new `AI_LIMITER` rate-limit binding (per IP, short window, e.g. 5 per 60 s) in both the top-level and production config.

### Endpoints and pages (JS off first, island on top)

- `POST /api/ai/review` with Zod body `{ kind, lang, target? , answers? }`. Signed-out students' device answers come in `answers` (validated by the existing Find my match schema); signed-in students' answers are read from `profiles.quiz`. Returns the answer JSON or a typed error (`limit`, `off`, `failed`).
- No-JS path: the button is a `<form method="post">` to a server-rendered answer page (`/[lang]/ai/...`, `prerender = false`, never cached) that shows the same card. Without JS, signed-out students get the plain summary (their answers are only on the device); the results-page review uses the session cookie answers when present.
- Island `AiReview.tsx` (`client:visible`): intercepts the form, sends device answers when present, shows loading, then the card inline.

### Where it shows

- **Results page** (`match/results.astro`): a "Write my review" section under the summary, above the cards. Facts: the answers (without free text) plus the top 5 ranked programs with their reasons, warnings, chance, cost, total years.
- **University and program pages**: a button in the summary column (desktop) and below `SummaryBox` (phone). Label changes with mode: "Does this fit me?" / "Summarize for me".
- **Tracker item** (`my/tracker/...`): "What should I do next?" Signed in only (the tracker already is). Facts: stage, deadline, days left, open and done tasks, today's date.
- Every card is labelled "Written by AI from Clavis data. Check the Source before you decide." and keeps the record's Last checked · Source nearby.

### Also changes

- Privacy page (3 languages): what is sent to Google, that it is never linked to a name, that free-tier requests may be used by Google.
- `SPEC.md`: replace "An AI review of the results comes later" with a short "AI reviews" section; add `GEMINI_API_KEY` to the secrets list and `DEPLOY.md` step.
- CSP: nothing new in the browser (calls are server-side).

### Tests

- Unit: facts builders (unknowns, totals), number guard, Zod parsing of good and broken replies, key hashing, caps (global, user, IP), cron cleanup.
- E2E with `GEMINI_FAKE=1`: each of the four kinds with JS on and off; limit-reached and AI-off states; nothing personal in the outgoing request (fake records what it was sent).

## Calls made in the design (check these)

- "Does this fit me?" facts come from our own scoring: the program (or, on a university page, its programs) is run through `rankPrograms` with the student's answers, so chance, reasons, warnings and hard exclusions are ours and the AI only explains them.
- Half-finished answers count as no answers: the button writes the plain summary.
- Personal reviews are saved for 7 days without a user id, so the same answers on the same data don't spend quota twice.
- Defaults: 15 AI calls per signed-in student a day, 5 per signed-out IP a day; the global cap is set from Google's table.
- Work goes on a new branch `ai-reviews` off `match-flow`.

## Left to the builder

- Exact model id and the cap numbers (from Google's current free-tier table).
- Prompt wording and length limits; the Turkmen and Russian style notes (use the `turkmen-writing` skill).
- Visual details, from the Gemini design pass, within tokens.
- Whether the Worker's location causes "region not supported" errors from Gemini in production; if so, try a placement hint and report back.

## Later ideas (not in this project)

- Discussions: turn rough notes into a clear question; summarize a long thread.
- Admin: turn an official page into a draft record for the importer.
- Chat on records, once a paid or larger plan is chosen.
