import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { MatchAnswers } from '../../../src/lib/match/answers.ts';
import { availableFields } from '../../../src/lib/match/candidates.ts';
import { findMatchResults } from '../../../src/lib/match/results.ts';
import { createTestDb, TODAY, type TestDb } from './test-db.ts';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
}, 60_000);
afterAll(async () => {
  await t?.dispose();
});

const answers = (o: Partial<MatchAnswers> = {}): MatchAnswers => ({
  version: 2,
  role: 'student',
  start: 'next_year',
  knowsMajor: true,
  fields: [],
  subjects: [],
  work: [],
  countries: 'any',
  place: 'any',
  languages: ['any'],
  tests: {},
  englishLevel: null,
  grade5: null,
  preYear: 'yes',
  budgetUsd: null,
  scholarship: 'no',
  priorities: [],
  ...o,
});

const find = (
  a: Partial<MatchAnswers>,
  o: Parameters<typeof findMatchResults>[2] extends infer P ? Partial<P> : never = {},
) => findMatchResults(t.db, answers(a), { lang: 'en', today: TODAY, ...o });
const ids = (r: Awaited<ReturnType<typeof find>>) => r.programs.map((s) => s.candidate.program.id);

describe('match results', () => {
  test('not-sure path suggests majors that have programs (activities and old work)', async () => {
    const r = await find({
      knowsMajor: false,
      subjects: ['biology'],
      activities: { patient: 'yes', body: 'yes' },
    });
    const available = await availableFields(t.db);
    expect(r.majors[0]?.field).toBe('medicine');
    expect(r.majors.length).toBeGreaterThan(0);
    for (const m of r.majors) expect(available.has(m.field)).toBe(true);
    // Programs come from the suggested majors only.
    const fields = new Set(r.majors.map((m) => m.field));
    for (const s of r.programs)
      expect(fields.has(s.candidate.program.field ?? 'business')).toBe(true);
    // Old work answers still suggest majors.
    const legacy = await find({ knowsMajor: false, subjects: ['biology'], work: ['care'] });
    expect(legacy.majors[0]?.field).toBe('medicine');
    expect((await find({ fields: ['law'] })).majors).toEqual([]);
  });

  test('results are ranked and paged', async () => {
    const all = await find({}, { pageSize: 100 });
    expect(all.total).toBeGreaterThan(6);
    const first = await find({}, { pageSize: 3 });
    const second = await find({}, { pageSize: 3, page: 2 });
    expect(first.total).toBe(all.total);
    expect(first.hasMore).toBe(true);
    expect(ids(first)).toEqual(ids(all).slice(0, 3));
    expect(ids(second)).toEqual(ids(all).slice(3, 6));
    const last = await find({}, { pageSize: 3, page: Math.ceil(all.total / 3) });
    expect(last.hasMore).toBe(false);
  });

  test('universities list counts matches, best fit first', async () => {
    const r = await find({ countries: ['TR'] }, { pageSize: 100 });
    const counted = r.universities.reduce((sum, u) => sum + u.count, 0);
    expect(counted).toBe(r.total);
    // In the order of each university's best program in the ranking.
    const firstSeen = [...new Set(r.programs.map((s) => s.candidate.program.provider.id))].slice(
      0,
      r.universities.length,
    );
    expect(r.universities.map((u) => u.provider.id)).toEqual(firstSeen);
    expect(r.universities.find((u) => u.provider.id === 1)?.count).toBe(
      r.programs.filter((s) => s.candidate.program.provider.id === 1).length,
    );
  });

  test('focusField narrows to one major', async () => {
    const r = await find(
      { knowsMajor: false, subjects: ['biology', 'economics'], work: ['care'] },
      { focusField: 'medicine', pageSize: 100 },
    );
    expect(r.total).toBeGreaterThan(0);
    expect(r.programs.every((s) => s.candidate.program.field === 'medicine')).toBe(true);
    expect(r.majors.map((m) => m.field)).toContain('business'); // the cards stay
  });

  test('the MIT case end to end', async () => {
    const r = await find({ grade5: 3.9, countries: ['GB'], fields: ['engineering'] });
    expect(ids(r)).not.toContain(701);
    expect(r.dropped.competitive).toBeGreaterThanOrEqual(1);
    // A strong student sees it, as ambitious.
    const strong = await find({ grade5: 4.8, countries: ['GB'], fields: ['engineering'] });
    expect(strong.programs.find((s) => s.candidate.program.id === 701)?.chance).toBe('ambitious');
  });

  test('empty results suggest the budget step that brings most back', async () => {
    // Ankara: $3,500 tuition plus its living-cost estimate is over $5,000.
    const r = await find({ countries: ['TR'], fields: ['social_sciences'], budgetUsd: 5000 });
    expect(r.total).toBe(0);
    expect(r.dropped.budget).toBeGreaterThan(0);
    expect(r.relaxation).toMatchObject({ kind: 'budget', budgetUsd: 10000 });
    expect(r.relaxation?.more).toBeGreaterThan(0);
    // With results, no hint.
    expect((await find({ countries: ['TR'] })).relaxation).toBeNull();
  });
});
