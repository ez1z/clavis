/* eslint-disable @typescript-eslint/no-non-null-assertion -- tests read rows they just wrote */
/**
 * The AI request: which answers apply (mode), who may ask about a tracker item,
 * where a form goes back to, who is counted, and that nothing personal is sent.
 * Demo seed facts (see tracker.test.ts): program 101 is a bachelor's, 203 is a foundation year.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { lastFakeRequest, resetFakeRequest } from '../../../src/lib/ai/gemini.ts';
import {
  requestFromForm,
  runAiRequest,
  usableAnswers,
  type AiContext,
} from '../../../src/lib/ai/request.ts';
import { ensureProfile } from '../../../src/lib/account.ts';
import { getProgramPageById } from '../../../src/lib/db/queries.ts';
import { aiAnswers, aiUsage, user } from '../../../src/lib/db/schema.ts';
import type { Draft, MatchAnswers } from '../../../src/lib/match/answers.ts';
import { setNotes, trackTarget } from '../../../src/lib/tracker.ts';
import { createTestDb, TODAY, type TestDb } from '../db/test-db.ts';

let t: TestDb;
let slug101 = '';
let uniSlug = '';
let slug203 = '';
beforeAll(async () => {
  t = await createTestDb();
  const opts = { lang: 'en' as const, today: TODAY };
  const p101 = await getProgramPageById(t.db, 101, opts);
  slug101 = p101!.program.slug;
  uniSlug = p101!.program.provider.slug;
  slug203 = (await getProgramPageById(t.db, 203, opts))!.program.slug;
}, 60_000);
afterAll(async () => t?.dispose());
beforeEach(async () => {
  await t.db.delete(aiAnswers);
  await t.db.delete(aiUsage);
  resetFakeRequest();
});

const complete: MatchAnswers = {
  version: 2,
  role: 'student',
  start: 'next_year',
  knowsMajor: true,
  fields: ['business', 'computing', 'engineering'],
  subjects: [],
  work: [],
  countries: 'any',
  place: 'any',
  languages: ['any'],
  tests: { ielts: 6.5 },
  englishLevel: null,
  grade5: 4.5,
  preYear: 'yes',
  budgetUsd: null,
  scholarship: 'no',
  priorities: [],
};
// Half-finished: the last step (priorities) is not answered yet.
const half: Draft = { ...complete };
delete half.priorities;

const env = {
  GEMINI_FAKE: '1',
  SITE_URL: 'http://localhost:4321',
  BETTER_AUTH_SECRET: 'test-secret',
};
const context = (o: Partial<AiContext> = {}): AiContext => ({
  env,
  db: t.db,
  today: TODAY,
  dataVersion: 7,
  ip: '203.0.113.9',
  // AI is for signed-in students only; tests about visitors pass userId: null.
  userId: 'ai-student',
  serverAnswers: async () => null,
  ...o,
});
const record = (target: object, extra: object = {}) => ({
  kind: 'record',
  lang: 'en',
  target,
  ...extra,
});
const program = (s = slug101) => ({ type: 'program', slug: s });
const sentFacts = () => {
  const body = lastFakeRequest() as { contents: { parts: { text: string }[] }[] };
  return JSON.parse(body.contents[0]!.parts[0]!.text) as Record<string, unknown>;
};

describe('mode of a record review', () => {
  it('complete answers from the device: "Does this fit me?"', async () => {
    const out = await runAiRequest(context(), record(program(), { answers: complete }));
    expect(out).toMatchObject({ ok: true, mode: 'record_fit' });
    expect(sentFacts()).toMatchObject({ kind: 'record_fit', subject: { type: 'program' } });
  });

  it('half-finished answers count as none: the plain summary', async () => {
    const out = await runAiRequest(context(), record(program(), { answers: half }));
    expect(out).toMatchObject({ ok: true, mode: 'record_summary' });
    expect(sentFacts()).not.toHaveProperty('answers');
  });

  it('no answers anywhere: the plain summary, for a program and a university', async () => {
    for (const target of [program(), { type: 'university', slug: uniSlug }]) {
      const out = await runAiRequest(context(), record(target));
      expect(out).toMatchObject({ ok: true, mode: 'record_summary' });
    }
  });

  it('answers the server holds (cookie or profile) are used when the device sends none', async () => {
    const held = context({ serverAnswers: async () => complete });
    expect(await runAiRequest(held, record(program()))).toMatchObject({ mode: 'record_fit' });
    // A half-finished device draft does not hide complete answers held by the server.
    expect(await runAiRequest(held, record(program(), { answers: half }))).toMatchObject({
      mode: 'record_fit',
    });
    // Half-finished answers held by the server are no answers.
    const halfHeld = context({ serverAnswers: async () => half });
    expect(await runAiRequest(halfHeld, record(program()))).toMatchObject({
      mode: 'record_summary',
    });
  });

  it('signed in, the account answers win over answers on this device', async () => {
    const held = { ...complete };
    const serverAnswers = async () => held;
    expect(await usableAnswers({ serverAnswers, userId: 'u1' }, complete)).toBe(held);
    expect(await usableAnswers({ serverAnswers, userId: null }, complete)).not.toBe(held);
    // Signed in without complete answers in the account: this device's are used.
    const none = async () => null;
    expect(await usableAnswers({ serverAnswers: none, userId: 'u1' }, complete)).not.toBeNull();
  });

  it('a university with answers is scored on its bachelor programs', async () => {
    const out = await runAiRequest(
      context(),
      record({ type: 'university', slug: uniSlug }, { answers: complete }),
    );
    expect(out).toMatchObject({ ok: true, mode: 'record_fit' });
    expect(sentFacts()).toMatchObject({ subject: { type: 'university' } });
  });

  it('a foundation year has nothing to score, so it gets the summary', async () => {
    const out = await runAiRequest(context(), record(program(slug203), { answers: complete }));
    expect(out).toMatchObject({ ok: true, mode: 'record_summary' });
  });

  it('an unknown record or a broken request is refused', async () => {
    expect(await runAiRequest(context(), record(program('no-such-program')))).toEqual({
      ok: false,
      error: 'notFound',
    });
    expect(await runAiRequest(context(), { kind: 'record', lang: 'en' })).toEqual({
      ok: false,
      error: 'invalid',
    });
    expect(await runAiRequest(context(), { kind: 'chat', lang: 'en' })).toEqual({
      ok: false,
      error: 'invalid',
    });
    expect(await runAiRequest(context(), record({ type: 'program', slug: '../x' }))).toMatchObject({
      ok: false,
      error: 'invalid',
    });
  });
});

describe('match review', () => {
  it('needs complete answers', async () => {
    expect(await runAiRequest(context(), { kind: 'match_review', lang: 'en' })).toEqual({
      ok: false,
      error: 'answers',
    });
    expect(
      await runAiRequest(context(), { kind: 'match_review', lang: 'en', answers: half }),
    ).toEqual({ ok: false, error: 'answers' });
  });

  it('writes from the ranked top programs', async () => {
    const out = await runAiRequest(context({ serverAnswers: async () => complete }), {
      kind: 'match_review',
      lang: 'en',
    });
    expect(out).toMatchObject({ ok: true, mode: 'match_review' });
    const facts = sentFacts();
    expect((facts['top'] as unknown[]).length).toBeLessThanOrEqual(5);
    expect(facts['matches_total']).toBeGreaterThanOrEqual((facts['top'] as unknown[]).length);
  });
});

describe('tracker item', () => {
  async function newUser(id: string, name = '', email = `${id}@mail.test`) {
    await t.db.insert(user).values({ id, name, email, emailVerified: true });
    await ensureProfile(t.db, id, 'en');
    return id;
  }
  const next = (id: number) => ({ kind: 'tracker_next', lang: 'en', target: { trackerId: id } });

  it('needs a signed-in student who owns the item', async () => {
    const mine = await newUser('ai-owner');
    const other = await newUser('ai-other');
    const tracked = await trackTarget(t.db, mine, { type: 'program', id: 101 });
    if (!tracked.ok) throw new Error('track failed');

    expect(await runAiRequest(context({ userId: null }), next(tracked.id))).toEqual({
      ok: false,
      error: 'auth',
    });
    expect(await runAiRequest(context({ userId: other }), next(tracked.id))).toEqual({
      ok: false,
      error: 'notFound',
    });
    expect(await runAiRequest(context({ userId: mine }), next(tracked.id))).toMatchObject({
      ok: true,
      mode: 'tracker_next',
    });
  });

  it('sends no name, email, user id or note to Gemini, and counts the user, not the IP', async () => {
    const id = await newUser('ai-private', 'Ayna Secretova', 'ayna.secret@mail.test');
    const tracked = await trackTarget(t.db, id, { type: 'program', id: 101 });
    if (!tracked.ok) throw new Error('track failed');
    await setNotes(t.db, id, tracked.id, 'my private note about Ayna');

    await runAiRequest(context({ userId: id }), next(tracked.id));
    const body = JSON.stringify(lastFakeRequest());
    for (const secret of [
      'Ayna',
      'Secretova',
      'ayna.secret',
      'ai-private',
      'private note',
      '203.0.113.9',
    ]) {
      expect(body).not.toContain(secret);
    }
    const subjects = (await t.db.select().from(aiUsage)).map((r) => r.subject).sort();
    expect(subjects).toEqual(['global', 'user:ai-private']);
  });
});

describe('who may ask, and who is counted', () => {
  it('a signed-out visitor gets no AI at all, and nothing is counted', async () => {
    for (const input of [
      record(program()),
      record(program(), { answers: complete }),
      { kind: 'match_review', lang: 'en', answers: complete },
    ]) {
      expect(await runAiRequest(context({ userId: null }), input)).toEqual({
        ok: false,
        error: 'auth',
      });
    }
    expect(lastFakeRequest()).toBeNull();
    expect(await t.db.select().from(aiUsage)).toEqual([]);
  });

  it('counts the student and the site, and says how many reviews are left today', async () => {
    const out = await runAiRequest(context(), record(program()));
    // Default caps: 15 per student, 100 for the site; one used.
    expect(out).toMatchObject({ ok: true, left: 14 });
    const subjects = (await t.db.select().from(aiUsage)).map((r) => r.subject).sort();
    expect(subjects).toEqual(['global', 'user:ai-student']);
    // The site's cap counts too, when it is the tighter one.
    const site = context({ env: { ...env, AI_DAILY_CAP: '3' } });
    expect(await runAiRequest(site, record(program(slug203)))).toMatchObject({ ok: true, left: 1 });
  });

  it('is off without a key, and the daily limit shows as limit', async () => {
    expect(
      await runAiRequest(
        context({ env: { SITE_URL: 'https://clavis.example', BETTER_AUTH_SECRET: 's' } }),
        record(program()),
      ),
    ).toEqual({ ok: false, error: 'off' });
    const tight = context({ env: { ...env, AI_USER_DAILY: '1' } });
    expect(await runAiRequest(tight, record(program()))).toMatchObject({ ok: true, left: 0 });
    // A different question (not saved yet) from the same student is over the cap.
    expect(await runAiRequest(tight, record(program(slug203)))).toEqual({
      ok: false,
      error: 'limit',
    });
    // A saved answer still comes back: it costs nothing.
    expect(await runAiRequest(tight, record(program()))).toMatchObject({ ok: true, left: 0 });
  });

  it('saved answers are served to the next reader without counting again', async () => {
    await runAiRequest(context(), record(program()));
    await runAiRequest(context({ userId: 'ai-student-2' }), record(program()));
    const global = (await t.db.select().from(aiUsage)).find((r) => r.subject === 'global');
    expect(global!.count).toBe(1);
  });
});

describe('the no-JavaScript form', () => {
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [k, v] of Object.entries(fields)) data.set(k, v);
    return data;
  };

  it('reads a record form and keeps a back path on this site', () => {
    const out = requestFromForm(
      'tk',
      form({
        kind: 'record',
        type: 'program',
        slug: 'demo-cs',
        back: '/tk/programs/demo-cs?tab=x',
      }),
    );
    expect(out.input).toEqual({
      kind: 'record',
      lang: 'tk',
      target: { type: 'program', slug: 'demo-cs' },
    });
    expect(out.back).toBe('/tk/programs/demo-cs?tab=x');
  });

  it('refuses a back address that leaves the site', () => {
    for (const back of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      'javascript:1',
      '',
    ]) {
      expect(requestFromForm('en', form({ kind: 'match_review', back })).back).toBe('/en');
    }
  });

  it('reads a tracker form and refuses a broken one', () => {
    expect(
      requestFromForm('en', form({ kind: 'tracker_next', trackerId: '12', back: '/en/my' })),
    ).toMatchObject({
      input: { kind: 'tracker_next', target: { trackerId: 12 } },
    });
    expect(
      requestFromForm('en', form({ kind: 'tracker_next', trackerId: 'abc' })).input,
    ).toBeNull();
    expect(
      requestFromForm('en', form({ kind: 'record', type: 'scholarship', slug: 'x' })).input,
    ).toBeNull();
    expect(requestFromForm('en', form({ kind: 'delete-everything' })).input).toBeNull();
  });
});
