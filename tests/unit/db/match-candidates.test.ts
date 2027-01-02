import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { pathways, programs, scholarships } from '../../../src/lib/db/schema.ts';
import type { MatchAnswers } from '../../../src/lib/match/answers.ts';
import {
  availableFields,
  coarseFilters,
  loadCandidates,
  type CoarseFilters,
} from '../../../src/lib/match/candidates.ts';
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

const load = (f: CoarseFilters) => loadCandidates(t.db, f, { lang: 'en', today: TODAY });
const ANYTHING = coarseFilters(answers(), []);

describe('match candidates', () => {
  test("returns visible bachelor's only, with city facts, competitiveness and pathways", async () => {
    const all = await load(ANYTHING);
    const byId = new Map(all.map((c) => [c.program.id, c]));
    expect(all.length).toBeGreaterThan(5);
    expect(all.every((c) => c.program.level === 'bachelor')).toBe(true);
    expect(byId.has(105)).toBe(false); // a draft
    expect(byId.has(901)).toBe(false); // at an unpublished university
    // Ministry-approved first.
    const approved = all.map((c) => c.program.provider.ministryStatus === 'approved');
    expect(approved).toEqual([...approved].sort((a, b) => Number(b) - Number(a)));

    const business = byId.get(101);
    expect(business?.city.size?.value).toBe('big'); // Istanbul
    expect(business?.competitiveness?.level).toBe('open'); // its university's
    expect(business?.firstYearUsd).toBeGreaterThanOrEqual(6000);
    expect(business?.livingConfirmed).toBe(true); // Demo University 1 publishes living costs
    expect(business?.requirements.ieltsMin).toBe(6);
    expect(business?.scholarships).toContainEqual({ coverage: 'full', openToTurkmen: 'yes' });

    const medicine = byId.get(103);
    expect(medicine?.competitiveness?.level).toBe('competitive'); // its own
    expect(medicine?.firstYearUsd).toBeNull(); // tuition not confirmed
    expect(medicine?.livingConfirmed).toBe(true);
    expect(medicine?.pathways).toEqual([
      { programId: 104, level: 'language', years: 1, ieltsMin: null },
    ]);
    expect(byId.get(701)?.competitiveness?.level).toBe('very_competitive');
    expect(byId.get(701)?.livingConfirmed).toBe(false); // Manchester has no living cost
    expect(byId.get(701)?.scholarships).toContainEqual({
      coverage: 'partial',
      openToTurkmen: 'unknown',
    });
    expect(byId.get(601)?.livingConfirmed).toBe(true); // Budapest city estimate (EUR)
    expect(
      byId
        .get(601)
        ?.pathways.map((p) => p.programId)
        .sort((a, b) => a - b),
    ).toEqual([602, 1201]);
    expect(byId.get(601)?.pathways.find((p) => p.programId === 602)?.ieltsMin).toBe(5);
    // Kazan has no facts or living cost: all of them not confirmed.
    expect(byId.get(502)?.city.safety).toBeNull();
    expect(byId.get(502)?.livingConfirmed).toBe(false);
  });

  test('filters by countries, fields and languages', async () => {
    const f = coarseFilters(
      answers({ countries: ['TR'], fields: ['business', 'computing'], languages: ['en'] }),
      [],
    );
    const ids = (await load(f)).map((c) => c.program.id).sort((a, b) => a - b);
    expect(ids).toEqual([101, 102]);
    // Not sure what to study: the suggested majors' fields.
    const unsure = coarseFilters(answers({ knowsMajor: false, countries: ['TR'] }), [
      { field: 'medicine', points: 6, because: ['biology'], tied: false },
    ]);
    expect((await load(unsure)).map((c) => c.program.id)).toEqual([103]);
  });

  test('country-wide scholarships are attached', async () => {
    await t.db.insert(scholarships).values({
      id: 950,
      slug: 'test-country-wide',
      name: 'Country-wide test grant',
      provider: 'Test',
      countryCode: 'RU',
      coverage: 'full',
      rolling: true,
      openToTurkmen: 'yes',
      lastChecked: TODAY,
      sourceUrl: 'https://example.org/grant',
      published: true,
    });
    try {
      const all = await load(ANYTHING);
      const ru = all.filter((c) => c.program.provider.countryCode === 'RU');
      expect(ru.length).toBeGreaterThan(0);
      for (const c of ru)
        expect(c.scholarships).toContainEqual({ coverage: 'full', openToTurkmen: 'yes' });
      // Turkish programs only get their own university's grant.
      expect(all.find((c) => c.program.id === 101)?.scholarships).toHaveLength(1);
    } finally {
      await t.db.delete(scholarships).where(inArray(scholarships.id, [950]));
    }
  });

  test('other languages only via a language year', async () => {
    const hu = {
      providerType: 'university' as const,
      universityId: 6,
      field: 'computing' as const,
      languageOfStudy: 'hu',
      durationYears: 4,
      lastChecked: TODAY,
      sourceUrl: 'https://example.org/hu',
      published: true,
    };
    await t.db.insert(programs).values([
      {
        ...hu,
        id: 6001,
        slug: 'test-hu-no-year',
        name: 'Taught in Hungarian, no year',
        level: 'bachelor',
        preYearRequired: 'no' as const,
      },
      {
        ...hu,
        id: 6002,
        slug: 'test-hu-with-year',
        name: 'Taught in Hungarian, with year',
        level: 'bachelor',
        preYearRequired: 'no' as const,
      },
      {
        ...hu,
        id: 6003,
        slug: 'test-hu-language-year',
        name: 'Hungarian Language Year',
        level: 'language',
        field: null,
        durationYears: 1,
      },
    ]);
    await t.db.insert(pathways).values({ id: 6000, fromProgramId: 6003, toProgramId: 6002 });
    try {
      const other = coarseFilters(answers({ languages: ['other_after_year'] }), []);
      expect((await load(other)).map((c) => c.program.id)).toEqual([6002]);
      const withEnglish = coarseFilters(
        answers({ languages: ['en', 'other_after_year'], countries: ['HU'] }),
        [],
      );
      expect((await load(withEnglish)).map((c) => c.program.id).sort((a, b) => a - b)).toEqual([
        601, 6002,
      ]);
      expect((await load(ANYTHING)).some((c) => c.program.id === 6001)).toBe(true);
    } finally {
      await t.db.delete(pathways).where(inArray(pathways.id, [6000]));
      await t.db.delete(programs).where(inArray(programs.id, [6001, 6002, 6003]));
    }
  });

  test('coarse filters are canonical', () => {
    const a = coarseFilters(
      answers({ countries: ['TR', 'HU'], fields: ['law', 'business'], languages: ['ru', 'en'] }),
      [],
    );
    const b = coarseFilters(
      answers({
        countries: ['HU', 'TR', 'HU'],
        fields: ['business', 'law'],
        languages: ['en', 'ru'],
      }),
      [],
    );
    expect(a).toEqual(b);
    expect(a).toEqual({
      countries: ['HU', 'TR'],
      fields: ['business', 'law'],
      languages: ['en', 'ru'],
      otherLanguages: false,
    });
    expect(ANYTHING).toEqual({ countries: [], fields: [], languages: [], otherLanguages: false });
  });

  test('candidates are cached per data version, language and filters', async () => {
    const store = new Map<string, Response>();
    const cache = {
      match: async (req: Request) => store.get(req.url)?.clone(),
      put: async (req: Request, res: Response) => void store.set(req.url, res),
    } as unknown as Cache;
    const opts = {
      lang: 'en' as const,
      today: TODAY,
      cache,
      cacheKeyBase: 'https://clavis.test/__cache/dev/v7',
    };
    const f = coarseFilters(answers({ countries: ['TR'] }), []);
    const first = await loadCandidates(t.db, f, opts);
    expect([...store.keys()]).toEqual([
      `https://clavis.test/__cache/dev/v7/match-candidates/en?countries=TR&today=${TODAY}`,
    ]);
    expect(store.values().next().value?.headers.get('Cache-Control')).toBe('max-age=600');
    // A second load comes from the cache, even if the database changed.
    await t.db.delete(scholarships).where(inArray(scholarships.id, [-1]));
    expect(await loadCandidates(t.db, f, opts)).toEqual(first);
  });

  test("fields with a visible bachelor's", async () => {
    const fields = await availableFields(t.db);
    expect(fields.has('computing')).toBe(true);
    expect(fields.has('medicine')).toBe(true);
    expect(fields.has('education')).toBe(false);
  });
});
