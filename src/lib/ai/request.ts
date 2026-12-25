/**
 * One AI review request, from the form (no JavaScript) or from the island: who
 * is asking, which answers apply, which facts are built, then `writeReview`.
 * The endpoint and the page both call `runAiRequest`, so they cannot differ.
 * Plain functions over a context (db, user, env), so they are unit tested
 * against the local D1; the Worker-only parts are in `context.ts`.
 *
 * Which answers a review uses: complete answers sent from the device, else the
 * ones the server holds (flow cookie, then profile). Half-finished answers
 * count as none, so a record then gets the plain summary.
 */
import { and, eq } from 'drizzle-orm';
import * as z from 'zod';
import { LANGS, type Lang } from '../../i18n/config.ts';
import { safeNextPath } from '../auth/next.ts';
import { getUniversityPage, type UniversityPage } from '../db/catalog.ts';
import type { Db } from '../db/client.ts';
import {
  getProgramWithPathways,
  rowToCityFacts,
  type CityFactsView,
  type ProgramPage,
} from '../db/queries.ts';
import { cityFacts } from '../db/schema.ts';
import { isComplete, readStored, type Draft, type MatchAnswers } from '../match/answers.ts';
import { loadRecordCandidates, availableFields } from '../match/candidates.ts';
import { suggestMajors, type SuggestedMajor } from '../match/interests.ts';
import { findMatchResults } from '../match/results.ts';
import { CANDIDATE_CAP } from '../match/tuning.ts';
import { getTrackerItem } from '../tracker.ts';
import type { Answer } from './answer.ts';
import {
  factsJson,
  matchReviewFacts,
  recordFitFacts,
  recordSummaryFacts,
  trackerNextFacts,
  type Facts,
} from './facts.ts';
import { PERSONAL_KINDS, type AiKind } from './prompts.ts';
import { capsOf, writeReview, type ReviewEnv } from './review.ts';
import { GLOBAL_SUBJECT, remaining, userSubject } from './store.ts';

export const REQUEST_KINDS = ['match_review', 'record', 'tracker_next'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

const slug = z
  .string()
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const aiRequestSchema = z.object({
  kind: z.enum(REQUEST_KINDS),
  lang: z.enum(LANGS),
  target: z
    .union([
      z.object({ type: z.enum(['program', 'university']), slug }).strict(),
      z.object({ trackerId: z.number().int().positive().max(2_147_483_647) }).strict(),
    ])
    .optional(),
  /** Answers kept on the device (signed-out students); checked by `readStored`. */
  answers: z.unknown().optional(),
});
export type AiRequest = z.infer<typeof aiRequestSchema>;

export type AiError =
  'off' | 'limit' | 'rate' | 'failed' | 'invalid' | 'auth' | 'notFound' | 'answers';
export type AiOutcome =
  | {
      ok: true;
      answer: Answer;
      mode: AiKind;
      /** New AI reviews the student can still ask for today (saved ones cost none). */
      left: number;
    }
  | { ok: false; error: AiError };

/** HTTP status for each error, shared by the endpoint and the page. */
export const ERROR_STATUS: Record<AiError, number> = {
  off: 503,
  limit: 429,
  rate: 429,
  failed: 502,
  invalid: 400,
  auth: 401,
  notFound: 404,
  answers: 422,
};

export interface AiContext {
  env: ReviewEnv & { BETTER_AUTH_SECRET?: string };
  db: Db;
  /** Today in Ashgabat (`YYYY-MM-DD`): the day for counts and deadlines. */
  today: string;
  dataVersion: number;
  ip: string;
  /** The signed-in account, if any. Its id never goes into the facts. */
  userId: string | null;
  /** The answers the server already holds (flow cookie, else profile); asked only when needed. */
  serverAnswers: () => Promise<Draft | null>;
  /** The candidate cache for ranking (`candidateCache`), when there is one. */
  candidateOpts?: { cache?: Cache; cacheKeyBase?: string };
  deps?: { fetch?: typeof fetch };
}

/** The answers a review may use, or null when none are complete. */
export async function usableAnswers(
  ctx: Pick<AiContext, 'serverAnswers' | 'userId'>,
  fromDevice: unknown,
): Promise<MatchAnswers | null> {
  const device = fromDevice === undefined ? null : readStored(fromDevice);
  const fromThisDevice = device && isComplete(device) ? device : null;
  // Signed in, the account's answers win: this device may hold older ones.
  if (ctx.userId) {
    const held = await ctx.serverAnswers();
    return held && isComplete(held) ? held : fromThisDevice;
  }
  if (fromThisDevice) return fromThisDevice;
  const held = await ctx.serverAnswers();
  return held && isComplete(held) ? held : null;
}

async function cityOf(
  db: Db,
  provider: { countryCode: string; city: string },
): Promise<CityFactsView> {
  const [row] = await db
    .select()
    .from(cityFacts)
    .where(and(eq(cityFacts.countryCode, provider.countryCode), eq(cityFacts.city, provider.city)))
    .limit(1);
  return rowToCityFacts(row);
}

type Built = { facts: Facts } | { error: AiError };

async function matchReview(ctx: AiContext, req: AiRequest): Promise<Built> {
  const answers = await usableAnswers(ctx, req.answers);
  if (!answers) return { error: 'answers' };
  // Everything ranked, so "matches_total" is the real count; the facts keep the top five.
  const results = await findMatchResults(ctx.db, answers, {
    lang: req.lang,
    today: ctx.today,
    page: 1,
    pageSize: CANDIDATE_CAP,
    ...ctx.candidateOpts,
  });
  if (results.programs.length === 0) return { error: 'answers' };
  return {
    facts: matchReviewFacts({
      lang: req.lang,
      dataVersion: ctx.dataVersion,
      answers,
      ranked: results.programs,
    }),
  };
}

type Loaded = { type: 'program'; page: ProgramPage } | { type: 'university'; page: UniversityPage };

async function loadRecord(
  db: Db,
  target: { type: 'program' | 'university'; slug: string },
  options: { lang: Lang; today: string },
): Promise<Loaded | null> {
  if (target.type === 'program') {
    const page = await getProgramWithPathways(db, target.slug, options);
    return page ? { type: 'program', page } : null;
  }
  const page = await getUniversityPage(db, target.slug, options);
  return page ? { type: 'university', page } : null;
}

async function record(ctx: AiContext, req: AiRequest): Promise<Built> {
  const target = req.target;
  if (!target || !('slug' in target)) return { error: 'invalid' };
  const options = { lang: req.lang, today: ctx.today };
  const loaded = await loadRecord(ctx.db, target, options);
  if (!loaded) return { error: 'notFound' };

  const answers = await usableAnswers(ctx, req.answers);
  if (answers) {
    const candidates = await loadRecordCandidates(
      ctx.db,
      loaded.type === 'program'
        ? { programId: loaded.page.program.id }
        : { universityId: loaded.page.university.id },
      options,
    );
    // A foundation or language program, or a university with no bachelor's, has nothing to score.
    if (candidates.length > 0) {
      const majors: SuggestedMajor[] = answers.knowsMajor
        ? []
        : suggestMajors(answers.subjects, answers.work, await availableFields(ctx.db));
      const name =
        loaded.type === 'program' ? loaded.page.program.name : loaded.page.university.name;
      return {
        facts: recordFitFacts({
          lang: req.lang,
          today: ctx.today,
          dataVersion: ctx.dataVersion,
          answers,
          candidates,
          majors,
          subject: { type: loaded.type, name: name.text },
        }),
      };
    }
  }

  const base = { lang: req.lang, dataVersion: ctx.dataVersion };
  return {
    facts:
      loaded.type === 'program'
        ? recordSummaryFacts({
            ...base,
            type: 'program',
            page: loaded.page,
            city: await cityOf(ctx.db, loaded.page.program.provider),
          })
        : recordSummaryFacts({ ...base, type: 'university', page: loaded.page }),
  };
}

async function trackerNext(ctx: AiContext, req: AiRequest): Promise<Built> {
  if (!ctx.userId) return { error: 'auth' };
  const target = req.target;
  if (!target || !('trackerId' in target)) return { error: 'invalid' };
  // Only the signed-in student's own item is found.
  const found = await getTrackerItem(ctx.db, ctx.userId, target.trackerId, req.lang);
  if (!found) return { error: 'notFound' };
  return {
    facts: trackerNextFacts({
      lang: req.lang,
      today: ctx.today,
      item: found.item,
      tasks: found.tasks,
    }),
  };
}

/**
 * How many new AI reviews this student can still ask for today: the room
 * under their own cap and under the whole site's cap, whichever is smaller.
 */
export function reviewsLeft(
  env: ReviewEnv,
  db: Db,
  userId: string,
  today: string,
  extra: string[] = [],
): Promise<number> {
  return remaining(db, [GLOBAL_SUBJECT, userSubject(userId), ...extra], capsOf(env), today);
}

/**
 * Builds the facts for a request and writes the review. AI is for signed-in
 * students only (Eziz, 2026-12-25): a visitor gets `auth` before any work, and
 * the button sends them to sign in. Rate limits are the caller's job.
 */
export async function runAiRequest(ctx: AiContext, input: unknown): Promise<AiOutcome> {
  const parsed = aiRequestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid' };
  const req = parsed.data;
  const userId = ctx.userId;
  if (!userId) return { ok: false, error: 'auth' };

  const built =
    req.kind === 'match_review'
      ? await matchReview(ctx, req)
      : req.kind === 'record'
        ? await record(ctx, req)
        : await trackerNext(ctx, req);
  if ('error' in built) return { ok: false, error: built.error };

  const subjects = [userSubject(userId)];
  const mode = built.facts.kind;
  const result = await writeReview(
    ctx.env,
    ctx.db,
    {
      kind: mode,
      lang: req.lang as Lang,
      facts: factsJson(built.facts),
      personal: PERSONAL_KINDS.includes(mode),
      subjects,
    },
    { ...ctx.deps, day: ctx.today },
  );
  if ('error' in result) return { ok: false, error: result.error };
  const left = await reviewsLeft(ctx.env, ctx.db, userId, ctx.today);
  return { ok: true, answer: result.answer, mode, left };
}

// ---------------------------------------------------------------------------
// The form (no JavaScript)
// ---------------------------------------------------------------------------

/** A posted form as a request; `back` is kept only if it is a path on this site. */
export function requestFromForm(
  lang: Lang,
  form: FormData,
): { input: AiRequest | null; back: string } {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };
  const back = safeNextPath(text('back')) ?? `/${lang}`;
  const kind = text('kind');
  const trackerId = text('trackerId');
  const type = text('type');
  const target = trackerId
    ? { trackerId: /^\d{1,10}$/.test(trackerId) ? Number(trackerId) : 0 }
    : type
      ? { type, slug: text('slug') }
      : undefined;
  const parsed = aiRequestSchema.safeParse({ kind, lang, ...(target ? { target } : {}) });
  return { input: parsed.success ? parsed.data : null, back };
}
