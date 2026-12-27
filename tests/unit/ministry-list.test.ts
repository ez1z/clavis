import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { cachePolicy } from '../../src/lib/cache.ts';
import { parseCheckQuery, serializeCheckQuery } from '../../src/lib/check-query.ts';
import {
  clavisMatches,
  foldName,
  getMinistryList,
  ministryCountries,
  ministryCountriesQuery,
  ministryRowsQuery,
  searchMinistryList,
} from '../../src/lib/ministry-list.ts';
import { createTestDb, type TestDb } from './db/test-db.ts';

const params = (qs: string) => new URLSearchParams(qs);

describe('check query', () => {
  test('keeps real words, a two-letter country and a page above 1', () => {
    expect(parseCheckQuery(params('q=%20Malaya%20&country=my&page=3'))).toEqual({
      q: 'Malaya',
      country: 'MY',
      page: 3,
    });
  });
  test('drops punctuation-only search, bad countries and bad pages', () => {
    expect(parseCheckQuery(params('q=%22*%22&country=Malaysia&page=0'))).toEqual({
      q: null,
      country: null,
      page: 1,
    });
    expect(parseCheckQuery(params('page=9999')).page).toBe(1);
  });
  test('serializes in a fixed order and leaves page 1 out', () => {
    expect(serializeCheckQuery({ q: 'pécs', country: 'HU', page: 1 })).toBe(
      'q=p%C3%A9cs&country=HU',
    );
    expect(serializeCheckQuery({ q: null, country: null, page: 2 })).toBe('page=2');
  });
  test('the page is cached per canonical query', () => {
    const policy = cachePolicy(new URL('https://x.test/tk/check?page=2&country=tr&x=1'));
    expect(policy?.query).toBe('country=TR&page=2');
  });
  test('folds accents and the dotless i', () => {
    expect(foldName('Yıldız Teknik Üniversitesi')).toBe('yildiz teknik universitesi');
    expect(foldName('University of Pécs')).toBe('university of pecs');
  });
});

describe('ministry list', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
  }, 60_000);
  afterAll(async () => {
    await t.dispose();
  });

  test('the demo list loads with its source and partial flag', async () => {
    const list = await getMinistryList(t.db, 'tk');
    expect(list).toMatchObject({ title: 'Demo sanaw', rowsRead: 5, complete: false });
  });

  test('countries come with their row counts', async () => {
    const countries = await ministryCountries(t.db, 'en', 1);
    expect(countries.find((c) => c.code === 'TR')).toEqual({
      code: 'TR',
      name: 'Türkiye',
      rows: 2,
    });
  });

  test('search finds a row by a word of its name and links the Clavis page', async () => {
    const found = await searchMinistryList(t.db, 'ru', 1, { q: 'du4', country: null, page: 1 });
    expect(found?.total).toBe(1);
    expect(found?.rows[0]).toMatchObject({
      name: 'Demo University 4 (DU4)',
      country: 'Россия',
      passes: true,
      university: { slug: 'demo-university-4', city: 'Moscow' },
    });
  });

  test('a country shows all its rows, failing ones too', async () => {
    const found = await searchMinistryList(t.db, 'en', 1, { q: null, country: 'TR', page: 1 });
    expect(found?.rows.map((r) => [r.name, r.passes])).toEqual([
      ['Demo University 1', true],
      ['Demo University 3', false],
    ]);
  });

  test('a row that names no Clavis university has no link', async () => {
    const found = await searchMinistryList(t.db, 'en', 1, { q: 'example', country: null, page: 1 });
    expect(found?.rows[0]?.university).toBeNull();
  });

  test('nothing to search gives no results block', async () => {
    expect(await searchMinistryList(t.db, 'en', 1, { q: null, country: null, page: 1 })).toBeNull();
  });

  test('Clavis matches are published universities only', async () => {
    const matches = await clavisMatches(t.db, 'demo university');
    expect(matches.length).toBeGreaterThan(0);
    expect(matches.map((m) => m.slug)).not.toContain('demo-university-9');
  });

  test('queries use indexes', async () => {
    const plans = [
      ministryCountriesQuery(t.db, 'en', 1),
      ministryRowsQuery(t.db, 'en', 1, { q: null, country: 'TR', page: 1 }),
      ministryRowsQuery(t.db, 'en', 1, { q: 'demo', country: null, page: 1 }),
    ];
    for (const query of plans) {
      const { sql, params } = query.toSQL();
      const plan = await t.d1
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .bind(...params)
        .all<{ detail: string }>();
      const scans = plan.results
        .map((r) => r.detail)
        .filter((d) => /^SCAN \w+$/.test(d) || /^SCAN \w+ AS/.test(d));
      expect(scans, sql).toEqual([]);
    }
  });

  test('a text search starts from the matching ids, not the whole list', async () => {
    const { sql, params } = ministryRowsQuery(t.db, 'en', 1, {
      q: 'demo',
      country: null,
      page: 1,
    }).toSQL();
    const plan = await t.d1
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .bind(...params)
      .all<{ detail: string }>();
    const details = plan.results.map((r) => r.detail);
    expect(
      details.some((d) => /SEARCH \S*ministry_list_entries\S* USING INTEGER PRIMARY KEY/.test(d)),
      details.join('\n'),
    ).toBe(true);
    expect(
      details.some((d) => d.includes('(list_id=?)')),
      details.join('\n'),
    ).toBe(false);
  });
});
