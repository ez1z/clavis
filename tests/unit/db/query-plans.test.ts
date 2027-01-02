/**
 * "Every search query must use an index; no full-table scans on public pages."
 * Reads SQLite's plan for each public query and fails on a plain `SCAN <table>`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  programCountQuery,
  programScholarshipsQuery,
  programSearchQuery,
  scholarshipProgramsQuery,
  scholarshipUniversityProgramsQuery,
  translationsQuery,
  universityProgramScholarshipsQuery,
  universityScholarshipsQuery,
  universitySearchQuery,
} from '../../../src/lib/db/queries.ts';
import {
  countriesQuery,
  countriesWithProgramsQuery,
  documentStepsQuery,
  scholarshipSearchQuery,
  studyLanguagesQuery,
} from '../../../src/lib/db/catalog.ts';
import {
  parseProgramFilters,
  parseScholarshipFilters,
  parseUniversityFilters,
} from '../../../src/lib/search/filters.ts';
import { savedCheckQuery, savedListQuery } from '../../../src/lib/account.ts';
import { essayListQuery, itemEssaysQuery } from '../../../src/lib/essays.ts';
import {
  availableFieldsQuery,
  candidateDetailQueries,
  matchCandidatesQuery,
  type CoarseFilters,
} from '../../../src/lib/match/candidates.ts';
import { CANDIDATE_CAP } from '../../../src/lib/match/tuning.ts';
import {
  testCentresQuery,
  testDatesQuery,
  testPlacesQuery,
} from '../../../src/lib/test-centres.ts';
import { boardQuery, mineQuery } from '../../../src/lib/requests.ts';
import { createTestDb, TODAY, type TestDb } from './test-db.ts';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
}, 60_000);
afterAll(async () => {
  await t.dispose();
});

async function fullScans(query: {
  toSQL(): { sql: string; params: unknown[] };
}): Promise<string[]> {
  const { sql, params } = query.toSQL();
  const plan = await t.d1
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .bind(...params)
    .all<{ detail: string }>();
  expect(plan.results.length).toBeGreaterThan(0);
  // "SCAN programs" is a full scan. Not scans of a table: "SEARCH … USING INDEX",
  // "SCAN … USING COVERING INDEX", "SCAN (subquery-n)" (the count window) and
  // "SCAN json_each VIRTUAL TABLE" (walking the one bound list of ids) and
  // "SCAN program_search VIRTUAL TABLE INDEX …" (an FTS5 MATCH, which uses its own index).
  return plan.results
    .map((row) => row.detail)
    .filter(
      (detail) =>
        /^SCAN (?!\(subquery)/.test(detail) &&
        !detail.includes('USING') &&
        !detail.startsWith('SCAN json_each VIRTUAL TABLE') &&
        !/^SCAN \w+_search VIRTUAL TABLE INDEX/.test(detail),
    );
}

const PROGRAM_QUERIES = [
  '',
  'level=bachelor',
  'country=GB',
  'field=computing&language=en',
  'min_tuition=1000&max_tuition=9000&sort=tuition',
  'length=3&length=5%2B',
  'total=4-or-less',
  'total=needs-pre-year&level=foundation',
  'total=direct-entry',
  'approved=1&sort=ranking',
  'scholarships=1&sort=deadline',
  'country=TR&country=RU&level=bachelor&level=language&field=business&length=4&total=4-or-less&approved=1&scholarships=1&page=2',
];

describe('query plans use indexes', () => {
  test.each(PROGRAM_QUERIES)('program search ?%s', async (query) => {
    const filters = parseProgramFilters(new URLSearchParams(query));
    expect(await fullScans(programSearchQuery(t.db, filters, TODAY))).toEqual([]);
  });

  test.each(['', 'status=approved', 'country=HU', 'foundation=1', 'scholarships=1&country=GB'])(
    'university search ?%s',
    async (query) => {
      const filters = parseUniversityFilters(new URLSearchParams(query));
      expect(await fullScans(universitySearchQuery(t.db, filters, TODAY))).toEqual([]);
    },
  );

  /** Plan lines inside correlated subqueries: work SQLite repeats for every row. */
  async function perRowWork(query: { toSQL(): { sql: string; params: unknown[] } }) {
    const { sql, params } = query.toSQL();
    const plan = await t.d1
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .bind(...params)
      .all<{ id: number; parent: number; detail: string }>();
    const inside = new Set<number>();
    for (const row of plan.results) {
      if (row.detail.startsWith('CORRELATED') || inside.has(row.parent)) inside.add(row.id);
    }
    return plan.results.filter((row) => inside.has(row.id)).map((row) => row.detail);
  }

  test('the scholarship and foundation filters are worked out once, not per row', async () => {
    const programs = await perRowWork(
      programSearchQuery(t.db, parseProgramFilters(new URLSearchParams('scholarships=1')), TODAY),
    );
    expect(programs.filter((d) => /\bsch\b|\bsp\b|\bsu\b/.test(d))).toEqual([]);
    for (const query of ['scholarships=1', 'foundation=1']) {
      const unis = await perRowWork(
        universitySearchQuery(t.db, parseUniversityFilters(new URLSearchParams(query)), TODAY),
      );
      expect(
        unis.filter((d) => /\b(sch|sp|su|pre|bach|pw)\b/.test(d)),
        query,
      ).toEqual([]);
    }
  });

  test('the live count has no ordering or path totals', async () => {
    const query = programCountQuery(
      t.db,
      parseProgramFilters(new URLSearchParams('level=bachelor')),
      TODAY,
    );
    expect(await fullScans(query)).toEqual([]);
    expect(query.toSQL().sql).not.toContain('order by');
    expect(await perRowWork(query)).toEqual([]);
  });

  test.each(['q=economics', 'q=medicine&level=bachelor&sort=tuition', 'q=türk dili'])(
    'program text search ?%s uses the FTS index',
    async (query) => {
      const filters = parseProgramFilters(new URLSearchParams(query));
      expect(await fullScans(programSearchQuery(t.db, filters, TODAY))).toEqual([]);
    },
  );

  test('university text search uses the FTS index', async () => {
    const filters = parseUniversityFilters(new URLSearchParams('q=demo&country=TR'));
    expect(await fullScans(universitySearchQuery(t.db, filters, TODAY))).toEqual([]);
  });

  test.each(['', 'coverage=full', 'country=TR&coverage=partial', 'closed=1', 'page=3'])(
    'scholarship search ?%s',
    async (query) => {
      const filters = parseScholarshipFilters(new URLSearchParams(query));
      expect(await fullScans(scholarshipSearchQuery(t.db, filters, TODAY))).toEqual([]);
    },
  );

  test("Home's upcoming scholarship deadlines", async () => {
    const filters = parseScholarshipFilters(new URLSearchParams());
    expect(await fullScans(scholarshipSearchQuery(t.db, filters, TODAY, 4, true))).toEqual([]);
  });

  test('countries for Home and the Country filter', async () => {
    expect(await fullScans(countriesQuery(t.db))).toEqual([]);
  });

  test('document steps for a program page', async () => {
    expect(await fullScans(documentStepsQuery(t.db, 'HU'))).toEqual([]);
  });

  test('countries with programs for the Home tiles', async () => {
    expect(await fullScans(countriesWithProgramsQuery(t.db))).toEqual([]);
  });

  test('study languages for the Language filter', async () => {
    expect(await fullScans(studyLanguagesQuery(t.db))).toEqual([]);
  });

  const NO_FILTERS: CoarseFilters = {
    countries: [],
    fields: [],
    languages: [],
    otherLanguages: false,
  };

  test.each<[string, CoarseFilters]>([
    [
      'countries, fields and languages',
      {
        countries: ['RU', 'TR'],
        fields: ['computing', 'law'],
        languages: ['en', 'ru'],
        otherLanguages: false,
      },
    ],
    [
      'another language after a language year',
      { ...NO_FILTERS, countries: ['HU'], otherLanguages: true },
    ],
    ['English or another language', { ...NO_FILTERS, languages: ['en'], otherLanguages: true }],
  ])('match candidates use an index (%s)', async (_name, f) => {
    expect(await fullScans(matchCandidatesQuery(t.db, f))).toEqual([]);
  });

  test('anywhere is capped and indexed', async () => {
    const query = matchCandidatesQuery(t.db, NO_FILTERS);
    expect(await fullScans(query)).toEqual([]);
    expect(query.toSQL().params.at(-1)).toBe(CANDIDATE_CAP);
  });

  test('match candidate details and available fields', async () => {
    const q = candidateDetailQueries(
      t.db,
      { programs: [101, 102, 601], universities: [1, 6], countries: ['TR', 'HU'] },
      TODAY,
    );
    for (const [name, query] of Object.entries(q)) {
      expect(await fullScans(query), name).toEqual([]);
    }
    expect(await fullScans(availableFieldsQuery(t.db))).toEqual([]);
  });

  test("a student's saved items", async () => {
    expect(await fullScans(savedListQuery(t.db, 'user-1'))).toEqual([]);
    expect(await fullScans(savedCheckQuery(t.db, 'user-1', { type: 'program', id: 101 }))).toEqual(
      [],
    );
  });

  test('translations lookup', async () => {
    const query = translationsQuery(
      t.db,
      'ru',
      { program: [101, 102], university: [1], college: [1], country: ['TR', 'GB'] },
      ['name', 'amount_text'],
    );
    expect(query).not.toBeNull();
    if (query) expect(await fullScans(query)).toEqual([]);
  });

  test('record pages start from their own links, not from every published record', async () => {
    // Without table statistics SQLite may start from the published index of the
    // other table and walk all of it: one D1 row read per published scholarship
    // or bachelor's program on every university, program and scholarship page.
    const starts = async (query: { toSQL(): { sql: string; params: unknown[] } }) => {
      const { sql, params } = query.toSQL();
      const plan = await t.d1
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .bind(...params)
        .all<{ detail: string }>();
      return plan.results[0]?.detail ?? '';
    };
    expect(await starts(universityScholarshipsQuery(t.db, 1))).toMatch(
      /^SEARCH scholarship_universities USING INDEX scholarship_universities_university_idx/,
    );
    expect(await starts(programScholarshipsQuery(t.db, 701))).toMatch(
      /^SEARCH scholarship_programs USING INDEX scholarship_programs_program_idx/,
    );
    expect(await starts(universityProgramScholarshipsQuery(t.db, 1))).toMatch(
      /^SEARCH programs USING INDEX programs_university_idx/,
    );
    expect(await starts(scholarshipProgramsQuery(t.db, 3))).toMatch(
      /^SEARCH scholarship_programs USING COVERING INDEX/,
    );
    expect(await starts(scholarshipUniversityProgramsQuery(t.db, 1))).toMatch(
      /^SEARCH scholarship_universities USING COVERING INDEX/,
    );
    for (const query of [
      universityScholarshipsQuery(t.db, 1),
      programScholarshipsQuery(t.db, 701),
      universityProgramScholarshipsQuery(t.db, 1),
      scholarshipProgramsQuery(t.db, 3),
      scholarshipUniversityProgramsQuery(t.db, 1),
    ]) {
      expect(await fullScans(query)).toEqual([]);
    }
  });

  test('test pages and the requirement lines on program pages', async () => {
    expect(await fullScans(testCentresQuery(t.db, 'sat'))).toEqual([]);
    expect(await fullScans(testDatesQuery(t.db, [1, 2], TODAY))).toEqual([]);
    expect(await fullScans(testPlacesQuery(t.db, ['ielts', 'sat']))).toEqual([]);
  });

  test("a student's essays, and the essays of one tracked application", async () => {
    expect(await fullScans(essayListQuery(t.db, 'user-1'))).toEqual([]);
    expect(await fullScans(itemEssaysQuery(t.db, 'user-1', 1))).toEqual([]);
  });
});

describe('requests', () => {
  test('the board and My requests use their indexes', async () => {
    for (const sort of ['top', 'new'] as const) {
      for (const kind of [null, 'feature'] as const) {
        expect(
          await fullScans(boardQuery(t.db, { sort, kind, page: 0 })),
          `${sort} ${kind}`,
        ).toEqual([]);
      }
    }
    expect(await fullScans(mineQuery(t.db, 'someone'))).toEqual([]);
  });
});
