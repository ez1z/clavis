/* eslint-disable @typescript-eslint/no-non-null-assertion -- tests read rows they just wrote */
/**
 * Essays and their AI review against a local D1 with the demo seed, with the
 * local Gemini fake (no key, no network) or a stubbed fetch.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getTranslations } from '../../src/i18n/index.ts';
import { deleteAccount, ensureProfile } from '../../src/lib/account.ts';
import { lastFakeRequest, resetFakeRequest } from '../../src/lib/ai/gemini.ts';
import { aiUsage, essays, user } from '../../src/lib/db/schema.ts';
import {
  countWords,
  createEssay,
  deleteEssay,
  essayFieldsSchema,
  getEssay,
  listEssays,
  listItemEssays,
  MAX_ESSAYS,
  MIN_REVIEW_WORDS,
  newEssaySchema,
  reviewEssay,
  reviewIsCurrent,
  saveEssay,
  type EssayFields,
} from '../../src/lib/essays.ts';
import { wordsText } from '../../src/lib/essays-view.ts';
import { deleteItem, trackTarget } from '../../src/lib/tracker.ts';
import { createTestDb, type TestDb } from './db/test-db.ts';

let t: TestDb;
let n = 0;
const DAY = '2026-12-25';
const FAKE_ENV = { GEMINI_FAKE: '1', SITE_URL: 'http://localhost:4321' };

beforeAll(async () => {
  t = await createTestDb();
}, 60_000);
afterAll(async () => t?.dispose());
beforeEach(async () => {
  await t.db.delete(aiUsage);
  resetFakeRequest();
});

async function newUser(): Promise<string> {
  const id = `essay-user-${++n}`;
  await t.db.insert(user).values({ id, name: '', email: `${id}@mail.test`, emailVerified: true });
  await ensureProfile(t.db, id, 'en');
  return id;
}

const words = (count: number, word = 'word') => Array.from({ length: count }, () => word).join(' ');

function fields(over: Partial<EssayFields> = {}): EssayFields {
  return {
    title: 'Personal statement',
    prompt: null,
    wordLimit: null,
    trackerItemId: null,
    body: '',
    ...over,
  };
}

async function newEssay(userId: string, over: Partial<EssayFields> = {}): Promise<number> {
  const created = await createEssay(t.db, userId, { ...fields(), ...over });
  if (!created.ok) throw new Error(created.error);
  if (over.body) await saveEssay(t.db, userId, created.id, fields(over));
  return created.id;
}

describe('countWords and wordsText', () => {
  it('counts runs that hold a letter or digit, in any script', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('  Hello,   world!\n\nNew line ')).toBe(4);
    expect(countWords('— • - 2027')).toBe(1);
    expect(countWords('Men Türkmenistandan. Я из Туркменистана.')).toBe(5);
  });

  it('shows the count against the limit, and how far over it is', () => {
    const en = getTranslations('en');
    expect(wordsText(en, 1, null)).toBe('1 word');
    expect(wordsText(en, 300, 650)).toBe('300 of 650 words');
    expect(wordsText(en, 700, 650)).toBe('700 of 650 words · 50 words over the limit');
    expect(wordsText(getTranslations('ru'), 5, null)).toBe('5 слов');
  });
});

describe('form input', () => {
  it('reads empty optional fields as none and normalises line breaks', () => {
    const parsed = essayFieldsSchema.parse({
      title: '  Why us  ',
      prompt: '   ',
      wordLimit: '',
      trackerItemId: '',
      body: 'One.\r\nTwo.\rThree.',
    });
    expect(parsed).toEqual({
      title: 'Why us',
      prompt: null,
      wordLimit: null,
      trackerItemId: null,
      body: 'One.\nTwo.\nThree.',
    });
    expect(
      newEssaySchema.parse({ title: 'A', wordLimit: '650', trackerItemId: '7' }),
    ).toMatchObject({ wordLimit: 650, trackerItemId: 7, prompt: null });
  });

  it('refuses an empty name, a silly limit and an over-long essay', () => {
    expect(newEssaySchema.safeParse({ title: '  ' }).success).toBe(false);
    expect(newEssaySchema.safeParse({ title: 'A', wordLimit: '0' }).success).toBe(false);
    expect(newEssaySchema.safeParse({ title: 'A', wordLimit: '99999' }).success).toBe(false);
    expect(essayFieldsSchema.safeParse({ ...fields(), body: 'x'.repeat(15_001) }).success).toBe(
      false,
    );
  });
});

describe('essays', () => {
  it('belong to their writer only', async () => {
    const alice = await newUser();
    const bob = await newUser();
    const id = await newEssay(alice, { body: 'Hello there.' });

    expect(await getEssay(t.db, bob, id)).toBeNull();
    expect(await saveEssay(t.db, bob, id, fields({ body: 'Taken over' }))).toBe(false);
    expect(await deleteEssay(t.db, bob, id)).toBe(false);
    expect(await listEssays(t.db, bob)).toEqual([]);

    const essay = await getEssay(t.db, alice, id);
    expect(essay).toMatchObject({ title: 'Personal statement', body: 'Hello there.', words: 2 });
    expect(await deleteEssay(t.db, alice, id)).toBe(true);
    expect(await getEssay(t.db, alice, id)).toBeNull();
  });

  it("links only to the writer's own tracked application, and outlives it", async () => {
    const alice = await newUser();
    const bob = await newUser();
    const tracked = await trackTarget(t.db, alice, { type: 'program', id: 101 });
    if (!tracked.ok) throw new Error('track failed');

    expect(await createEssay(t.db, bob, { ...fields(), trackerItemId: tracked.id })).toEqual({
      ok: false,
      error: 'notFound',
    });
    const id = await newEssay(alice, { trackerItemId: tracked.id });
    expect((await listItemEssays(t.db, alice, tracked.id)).map((e) => e.id)).toEqual([id]);
    expect(await listItemEssays(t.db, bob, tracked.id)).toEqual([]);

    // Stopping tracking keeps the essay, now linked to nothing.
    expect(await deleteItem(t.db, alice, tracked.id)).toBe(true);
    expect((await getEssay(t.db, alice, id))?.trackerItemId).toBeNull();
  });

  it(`stops at ${MAX_ESSAYS} essays per account`, async () => {
    const alice = await newUser();
    await t.db
      .insert(essays)
      .values(Array.from({ length: MAX_ESSAYS }, (_, i) => ({ userId: alice, title: `E${i}` })));
    expect(await createEssay(t.db, alice, fields())).toEqual({ ok: false, error: 'limit' });
  });

  it('go when the account is deleted', async () => {
    const alice = await newUser();
    const id = await newEssay(alice, { body: 'Mine.' });
    await deleteAccount(t.db, alice);
    expect(await t.db.select().from(essays).where(eq(essays.id, id))).toEqual([]);
  });
});

describe('AI review', () => {
  const body = `${words(MIN_REVIEW_WORDS)} and teh end.`;

  it('needs AI on, the essay, and enough words', async () => {
    const alice = await newUser();
    const short = await newEssay(alice, { body: words(MIN_REVIEW_WORDS - 1) });
    expect(await reviewEssay({}, t.db, alice, short, 'en', { day: DAY })).toEqual({
      ok: false,
      error: 'off',
    });
    expect(await reviewEssay(FAKE_ENV, t.db, alice, short, 'en', { day: DAY })).toEqual({
      ok: false,
      error: 'short',
    });
    const other = await newUser();
    expect(await reviewEssay(FAKE_ENV, t.db, other, short, 'en', { day: DAY })).toEqual({
      ok: false,
      error: 'notFound',
    });
  });

  it('keeps the review on the essay, and reuses it for the same text', async () => {
    const alice = await newUser();
    const id = await newEssay(alice, { body, wordLimit: 20, prompt: 'Why this field?' });

    const first = await reviewEssay(FAKE_ENV, t.db, alice, id, 'en', { day: DAY });
    expect(first).toMatchObject({ ok: true, saved: false });
    if (!first.ok) throw new Error('review failed');
    expect(first.review.grammar).toEqual([{ original: 'teh', suggestion: 'the', why: 'Spelling' }]);
    // Clavis counts the words and the fake sees it is over the limit.
    expect(first.review.improve[0]).toBe('You are over the word limit.');

    // What Gemini was sent: the essay and its question, nothing about the account.
    const sent = JSON.stringify(lastFakeRequest());
    expect(sent).toContain('Why this field?');
    expect(sent).toContain('teh end');
    expect(sent).not.toContain(alice);
    expect(sent).not.toContain('@mail.test');

    const essay = (await getEssay(t.db, alice, id))!;
    expect(essay.review).toEqual(first.review);
    expect(essay.reviewLang).toBe('en');
    expect(await reviewIsCurrent(FAKE_ENV, essay)).toBe(true);

    resetFakeRequest();
    const again = await reviewEssay(FAKE_ENV, t.db, alice, id, 'en', { day: DAY });
    expect(again).toMatchObject({ ok: true, saved: true });
    expect(lastFakeRequest()).toBeNull();

    // Changing the text makes the saved review out of date; a new one is written.
    await saveEssay(t.db, alice, id, fields({ body: `${body} More.`, wordLimit: 20 }));
    expect(await reviewIsCurrent(FAKE_ENV, (await getEssay(t.db, alice, id))!)).toBe(false);
    expect(await reviewEssay(FAKE_ENV, t.db, alice, id, 'ru', { day: DAY })).toMatchObject({
      ok: true,
      saved: false,
      review: { summary: 'Это тестовый ответ.' },
    });
  });

  it('counts each new review against the daily essay cap', async () => {
    const alice = await newUser();
    const id = await newEssay(alice, { body });
    const env = { ...FAKE_ENV, AI_ESSAY_DAILY: '1' };
    expect(await reviewEssay(env, t.db, alice, id, 'en', { day: DAY })).toMatchObject({ ok: true });
    await saveEssay(t.db, alice, id, fields({ body: `${body} Changed.` }));
    expect(await reviewEssay(env, t.db, alice, id, 'en', { day: DAY })).toEqual({
      ok: false,
      error: 'limit',
    });
    // The cap is per account and per day.
    expect(await reviewEssay(env, t.db, alice, id, 'en', { day: '2026-12-26' })).toMatchObject({
      ok: true,
    });
  });

  it("drops Gemini's lines that don't hold up, and fails on a broken reply", async () => {
    const alice = await newUser();
    const id = await newEssay(alice, { body });
    const reply = (text: unknown) =>
      (async () =>
        Response.json({
          candidates: [{ content: { parts: [{ text: JSON.stringify(text) }] } }],
        })) as unknown as typeof fetch;
    const env = { GEMINI_API_KEY: 'test-key' };

    const result = await reviewEssay(env, t.db, alice, id, 'en', {
      day: DAY,
      fetch: reply({
        summary: 'Clear and personal.',
        strengths: ['A warm opening.', 'You list 7 awards.'],
        improve: ['Say more about your goals.', 'x'.repeat(1000)],
        grammar: [
          { original: 'teh', suggestion: 'the', why: 'Spelling.' },
          { original: 'words that are not there', suggestion: 'x', why: 'Made up.' },
          { original: 'word', suggestion: 'word', why: 'No change.' },
        ],
      }),
    });
    expect(result).toEqual({
      ok: true,
      saved: false,
      // Default essay cap 3 a day; one used.
      left: 2,
      review: {
        summary: 'Clear and personal.',
        strengths: ['A warm opening.'],
        improve: ['Say more about your goals.'],
        grammar: [{ original: 'teh', suggestion: 'the', why: 'Spelling.' }],
      },
    });

    await saveEssay(t.db, alice, id, fields({ body: `${body} Next.` }));
    expect(
      await reviewEssay(env, t.db, alice, id, 'en', { day: DAY, fetch: reply({ points: [] }) }),
    ).toEqual({ ok: false, error: 'failed' });
  });
});
