/* eslint-disable @typescript-eslint/no-non-null-assertion -- tests read rows they just wrote */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PROMPT_VERSION } from '../../../src/lib/ai/prompts.ts';
import {
  answerKey,
  checkAndCount,
  cleanupAi,
  essaySubject,
  getSaved,
  ipSubject,
  save,
  userSubject,
} from '../../../src/lib/ai/store.ts';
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

const answer = { summary: 'Hi.', points: ['a'], warnings: [], next: [] };
const caps = { global: 3, user: 2, ip: 1 };
const DAY = '2026-12-16';

describe('answerKey', () => {
  it('is a SHA-256 hex that changes with any part', async () => {
    const k = await answerKey('match_review', 'en', 'm', '{"a":1}');
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(await answerKey('match_review', 'en', 'm', '{"a":1}')).toBe(k);
    expect(await answerKey('record_fit', 'en', 'm', '{"a":1}')).not.toBe(k);
    expect(await answerKey('match_review', 'ru', 'm', '{"a":1}')).not.toBe(k);
    expect(await answerKey('match_review', 'en', 'm2', '{"a":1}')).not.toBe(k);
    expect(await answerKey('match_review', 'en', 'm', '{"a":2}')).not.toBe(k);
  });

  it('includes the prompt version', async () => {
    const parts = ['match_review', 'en', 'm', PROMPT_VERSION, '{"a":1}'].join('\u001f');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    expect(await answerKey('match_review', 'en', 'm', '{"a":1}')).toBe(hex);
  });
});

describe('saved answers', () => {
  it('saves and reads back; a missing key is null', async () => {
    expect(await getSaved(t.db, 'k1')).toBeNull();
    await save(t.db, { key: 'k1', kind: 'match_review', lang: 'en', personal: true, answer });
    expect(await getSaved(t.db, 'k1')).toEqual(answer);
  });

  it('keeps the first answer for a key', async () => {
    const row = { key: 'k1', kind: 'record_summary', lang: 'en', personal: false };
    await save(t.db, { ...row, answer });
    await save(t.db, { ...row, answer: { ...answer, summary: 'Other.' } });
    expect((await getSaved(t.db, 'k1'))?.summary).toBe('Hi.');
  });

  it('ignores a damaged body', async () => {
    await t.db.insert(aiAnswers).values({
      key: 'bad',
      kind: 'x',
      lang: 'en',
      personal: 0,
      body: '{"summary":1}',
      createdAt: new Date().toISOString(),
    });
    expect(await getSaved(t.db, 'bad')).toBeNull();
  });
});

describe('checkAndCount', () => {
  it('counts every subject while under the caps', async () => {
    const subjects = ['global', userSubject('u1'), await ipSubject('1.2.3.4', DAY, 's3cret')];
    expect(await checkAndCount(t.db, subjects, { ...caps, ip: 2 }, DAY)).toEqual({ ok: true });
    const rows = await t.db.select().from(aiUsage);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.count === 1 && r.day === DAY)).toBe(true);
  });

  it('refuses at the per-user cap and counts nothing for that call', async () => {
    const subjects = ['global', userSubject('u1')];
    await checkAndCount(t.db, subjects, caps, DAY);
    await checkAndCount(t.db, subjects, caps, DAY);
    expect(await checkAndCount(t.db, subjects, caps, DAY)).toEqual({ ok: false, hit: 'user' });
    const rows = await t.db.select().from(aiUsage);
    expect(rows.find((r) => r.subject === 'global')?.count).toBe(2);
  });

  it('refuses at the global cap, and at the IP cap', async () => {
    await checkAndCount(t.db, ['global'], { ...caps, global: 1 }, DAY);
    expect(
      await checkAndCount(t.db, ['global', userSubject('u2')], { ...caps, global: 1 }, DAY),
    ).toEqual({
      ok: false,
      hit: 'global',
    });
    const ip = await ipSubject('9.9.9.9', DAY, 's3cret');
    await checkAndCount(t.db, [ip], caps, DAY);
    expect(await checkAndCount(t.db, ['global', ip], caps, DAY)).toEqual({ ok: false, hit: 'ip' });
  });

  it('does not let parallel calls pass the cap', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () => checkAndCount(t.db, ['global'], { ...caps, global: 3 }, DAY)),
    );
    expect(results.filter((r) => r.ok).length).toBeLessThanOrEqual(3);
    const [row] = await t.db.select().from(aiUsage);
    expect(row!.count).toBeLessThanOrEqual(3);
  });

  it('starts again on a new day, and hashes the IP with the day', async () => {
    await checkAndCount(t.db, [userSubject('u1')], { ...caps, user: 1 }, DAY);
    expect(
      await checkAndCount(t.db, [userSubject('u1')], { ...caps, user: 1 }, '2026-12-17'),
    ).toEqual({
      ok: true,
    });
    const a = await ipSubject('1.2.3.4', DAY, 's3cret');
    expect(a).toMatch(/^ip:[0-9a-f]{64}$/);
    expect(a).not.toContain('1.2.3.4');
    expect(await ipSubject('1.2.3.4', '2026-12-17', 's3cret')).not.toBe(a);
    expect(await ipSubject('1.2.3.4', DAY, 'other')).not.toBe(a);
  });

  it('never spends the global count for a student already at their cap', async () => {
    const subjects = ['global', userSubject('u1')];
    const results = await Promise.all(
      Array.from({ length: 6 }, () => checkAndCount(t.db, subjects, caps, DAY)),
    );
    const passed = results.filter((r) => r.ok).length;
    expect(passed).toBeLessThanOrEqual(caps.user);
    const rows = await t.db.select().from(aiUsage);
    expect(rows.find((r) => r.subject === 'global')?.count).toBe(passed);
  });

  it('refuses everything when a cap is zero', async () => {
    expect(await checkAndCount(t.db, ['global'], { ...caps, global: 0 }, DAY)).toEqual({
      ok: false,
      hit: 'global',
    });
  });
});

describe('cleanupAi', () => {
  it('removes personal answers after 7 days, others after 30, usage after 2', async () => {
    const at = (daysAgo: number) =>
      new Date(Date.parse(`${DAY}T12:00:00Z`) - daysAgo * 86_400_000).toISOString();
    const row = (key: string, personal: number, daysAgo: number) => ({
      key,
      kind: 'x',
      lang: 'en',
      personal,
      body: JSON.stringify(answer),
      createdAt: at(daysAgo),
    });
    await t.db
      .insert(aiAnswers)
      .values([
        row('p-old', 1, 9),
        row('p-new', 1, 3),
        row('s-old', 0, 40),
        row('s-mid', 0, 20),
        row('s-new', 0, 1),
      ]);
    await t.db.insert(aiUsage).values([
      { day: '2026-12-10', subject: 'global', count: 5 },
      { day: '2026-12-15', subject: 'global', count: 5 },
      { day: DAY, subject: 'global', count: 5 },
    ]);
    const removed = await cleanupAi(t.db, DAY);
    expect(removed).toEqual({ answers: 2, usage: 1 });
    const keys = (await t.db.select({ key: aiAnswers.key }).from(aiAnswers)).map((r) => r.key);
    expect(keys.sort()).toEqual(['p-new', 's-mid', 's-new']);
    expect((await t.db.select().from(aiUsage)).map((r) => r.day).sort()).toEqual([
      '2026-12-15',
      DAY,
    ]);
  });
});

describe('essay caps', () => {
  it('count essay reviews on their own cap, falling back to the user cap', async () => {
    const subjects = ['global', userSubject('e1'), essaySubject('e1')];
    const withEssay = { global: 10, user: 10, ip: 1, essay: 1 };
    expect(await checkAndCount(t.db, subjects, withEssay, DAY)).toEqual({ ok: true });
    expect(await checkAndCount(t.db, subjects, withEssay, DAY)).toEqual({
      ok: false,
      hit: 'essay',
    });
    // Without an essay cap the user cap applies.
    const subjects2 = [essaySubject('e2')];
    const noEssay = { global: 10, user: 2, ip: 1 };
    expect(await checkAndCount(t.db, subjects2, noEssay, DAY)).toEqual({ ok: true });
    expect(await checkAndCount(t.db, subjects2, noEssay, DAY)).toEqual({ ok: true });
    expect(await checkAndCount(t.db, subjects2, noEssay, DAY)).toEqual({ ok: false, hit: 'essay' });
  });
});
