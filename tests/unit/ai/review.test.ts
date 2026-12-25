/* eslint-disable @typescript-eslint/no-non-null-assertion -- tests read rows they just wrote */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { capsOf, writeReview, type ReviewRequest } from '../../../src/lib/ai/review.ts';
import { aiAnswers, aiUsage } from '../../../src/lib/db/schema.ts';
import { createTestDb, type TestDb } from '../db/test-db.ts';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb({ seed: false });
}, 60_000);
afterAll(async () => t?.dispose());
beforeEach(async () => {
  await t.db.delete(aiAnswers);
  await t.db.delete(aiUsage);
});

const env = { GEMINI_API_KEY: 'k', GEMINI_MODEL: 'm', SITE_URL: 'https://clavis.example' };
const request: ReviewRequest = {
  kind: 'record_summary',
  lang: 'en',
  facts: JSON.stringify({ kind: 'record_summary', lang: 'en', total_years: 4 }),
  personal: false,
  subjects: ['user:u1'],
};
const reply = (o: unknown) =>
  vi.fn(async () =>
    Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] }),
  );
const good = { summary: 'Four years of study: 4.', points: [], warnings: [], next: [] };
const deps = (fetchMock: ReturnType<typeof vi.fn>) => ({
  fetch: fetchMock as unknown as typeof fetch,
  day: '2026-12-16',
});
const usage = async () => (await t.db.select().from(aiUsage)).map((r) => [r.subject, r.count]);

describe('writeReview', () => {
  it('is off without a key', async () => {
    const out = await writeReview({ SITE_URL: 'https://clavis.example' }, t.db, request);
    expect(out).toEqual({ error: 'off' });
  });

  it('writes, saves and counts, then serves the saved answer without counting', async () => {
    const fetchMock = reply(good);
    const first = await writeReview(env, t.db, request, deps(fetchMock));
    expect(first).toEqual({ answer: good, saved: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await usage()).toEqual(
      expect.arrayContaining([
        ['global', 1],
        ['user:u1', 1],
      ]),
    );

    const again = await writeReview(env, t.db, request, deps(fetchMock));
    expect(again).toEqual({ answer: good, saved: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await usage()).find(([s]) => s === 'global')![1]).toBe(1);
  });

  it('keeps personal and plain answers under the personal flag', async () => {
    await writeReview(env, t.db, { ...request, personal: true }, deps(reply(good)));
    expect((await t.db.select().from(aiAnswers))[0]!.personal).toBe(1);
  });

  it('stops at the caps without calling Gemini', async () => {
    const fetchMock = reply(good);
    const small = { ...env, AI_USER_DAILY: '1' };
    await writeReview(small, t.db, request, deps(fetchMock));
    const other = { ...request, facts: request.facts.replace('4', '4.0') };
    expect(await writeReview(small, t.db, other, deps(fetchMock))).toEqual({ error: 'limit' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const none = { ...env, AI_DAILY_CAP: '0' };
    expect(await writeReview(none, t.db, other, deps(fetchMock))).toEqual({ error: 'limit' });
  });

  it('fails, and saves nothing, when the reply is broken or breaks the number guard', async () => {
    expect(await writeReview(env, t.db, request, deps(reply({ nope: 1 })))).toEqual({
      error: 'failed',
    });
    const invented = { ...good, summary: 'It takes 6 years.' };
    expect(await writeReview(env, t.db, request, deps(reply(invented)))).toEqual({
      error: 'failed',
    });
    expect(await t.db.select().from(aiAnswers)).toHaveLength(0);
  });

  it('drops a point with an invented number but keeps the answer', async () => {
    const mixed = { ...good, points: ['It costs 9999 USD.', 'Four years: 4.'] };
    const out = await writeReview(env, t.db, request, deps(reply(mixed)));
    expect(out).toEqual({ answer: { ...good, points: ['Four years: 4.'] }, saved: false });
  });

  it('fails when Gemini answers with an error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const down = vi.fn(async () => new Response('x', { status: 503 }));
    expect(await writeReview(env, t.db, request, deps(down))).toEqual({ error: 'failed' });
    warn.mockRestore();
  });

  it('works in fake mode on localhost', async () => {
    const fake = { GEMINI_FAKE: '1', SITE_URL: 'http://localhost:4321' };
    const out = await writeReview(fake, t.db, request);
    expect('answer' in out).toBe(true);
  });
});

describe('capsOf', () => {
  it('reads the vars and falls back on anything that is not a number', () => {
    expect(capsOf({})).toEqual({ global: 100, user: 15, ip: 5, essay: 5 });
    expect(
      capsOf({ AI_DAILY_CAP: '200', AI_USER_DAILY: '3', AI_IP_DAILY: '0', AI_ESSAY_DAILY: '2' }),
    ).toEqual({ global: 200, user: 3, ip: 0, essay: 2 });
    expect(capsOf({ AI_DAILY_CAP: 'lots', AI_USER_DAILY: '-1', AI_IP_DAILY: '' })).toEqual({
      global: 100,
      user: 15,
      ip: 5,
      essay: 5,
    });
  });
});
