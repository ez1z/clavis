/**
 * Reading test centres and their sittings for the test pages (/[lang]/tests)
 * and the requirement lines on program pages. Only published centres are shown.
 */
import { and, asc, eq, gte, inArray } from 'drizzle-orm';
import type { Lang } from '../i18n/config.ts';
import type { Db } from './db/client.ts';
import type { LocalText } from './db/queries.ts';
import { testCentres, testDates } from './db/schema.ts';
import type { TestCode, TestMode } from './db/values.ts';
import { PLACE_ORDER, placeGroup, type PlaceGroup } from './tests.ts';

/** How many coming sittings a centre lists. */
export const SITTINGS_SHOWN = 6;

export interface Sitting {
  id: number;
  testDate: string;
  registrationCloses: string | null;
  resultsDate: string | null;
}

export interface TestCentreView {
  id: number;
  mode: TestMode;
  group: PlaceGroup;
  name: string;
  place: LocalText | null;
  fee: { amount: number; currency: string; from: boolean } | null;
  /** Days to results; min null = "within max days". */
  results: { min: number | null; max: number } | null;
  note: LocalText | null;
  /** Coming sittings (test date today or later), soonest first. */
  sittings: Sitting[];
  lastChecked: string;
  sourceUrl: string | null;
}

/** A column per language, English when the page language is empty. */
export function localColumn(
  lang: Lang,
  en: string | null,
  tk: string | null,
  ru: string | null,
): LocalText | null {
  if (!en) return null;
  const own = lang === 'tk' ? tk : lang === 'ru' ? ru : en;
  return own ? { text: own, fallback: false } : { text: en, fallback: lang !== 'en' };
}

type CentreRow = typeof testCentres.$inferSelect;

export function centreView(lang: Lang, row: CentreRow, sittings: Sitting[]): TestCentreView {
  return {
    id: row.id,
    mode: row.mode,
    group: placeGroup(row),
    name: row.name,
    place: row.mode === 'online' ? null : localColumn(lang, row.place, row.placeTk, row.placeRu),
    fee:
      row.feeAmount !== null && row.feeCurrency
        ? { amount: row.feeAmount, currency: row.feeCurrency, from: row.feeFrom }
        : null,
    results:
      row.resultsDaysMax !== null || row.resultsDaysMin !== null
        ? {
            min: row.resultsDaysMin,
            max: row.resultsDaysMax ?? row.resultsDaysMin ?? 0,
          }
        : null,
    note: localColumn(lang, row.noteEn, row.noteTk, row.noteRu),
    sittings,
    lastChecked: row.lastChecked,
    sourceUrl: row.sourceUrl,
  };
}

export function testCentresQuery(db: Db, test: TestCode) {
  return db
    .select()
    .from(testCentres)
    .where(and(eq(testCentres.test, test), eq(testCentres.published, true)))
    .orderBy(asc(testCentres.id));
}

/** Coming sittings of these centres (the test date today or later). */
export function testDatesQuery(db: Db, centreIds: number[], today: string) {
  return db
    .select({
      id: testDates.id,
      centreId: testDates.centreId,
      testDate: testDates.testDate,
      registrationCloses: testDates.registrationCloses,
      resultsDate: testDates.resultsDate,
    })
    .from(testDates)
    .where(and(inArray(testDates.centreId, centreIds), gte(testDates.testDate, today)))
    .orderBy(asc(testDates.centreId), asc(testDates.testDate));
}

export function testPlacesQuery(db: Db, tests: readonly TestCode[]) {
  return db
    .select({
      test: testCentres.test,
      mode: testCentres.mode,
      countryCode: testCentres.countryCode,
    })
    .from(testCentres)
    .where(and(inArray(testCentres.test, [...tests]), eq(testCentres.published, true)));
}

/** Published centres for one test: Turkmenistan first, then online, then abroad. */
export async function getTestCentres(
  db: Db,
  lang: Lang,
  test: TestCode,
  today: string,
): Promise<TestCentreView[]> {
  const rows = await testCentresQuery(db, test);
  if (rows.length === 0) return [];
  const dates = await testDatesQuery(
    db,
    rows.map((r) => r.id),
    today,
  );
  const byCentre = new Map<number, Sitting[]>();
  for (const { centreId, ...sitting } of dates) {
    const list = byCentre.get(centreId) ?? [];
    if (list.length < SITTINGS_SHOWN) list.push(sitting);
    byCentre.set(centreId, list);
  }
  return rows
    .map((row) => centreView(lang, row, byCentre.get(row.id) ?? []))
    .sort((a, b) => PLACE_ORDER.indexOf(a.group) - PLACE_ORDER.indexOf(b.group));
}

/**
 * For the requirement lines on a program page: the best place each of these
 * tests can be taken (Turkmenistan, then online, then abroad). One indexed read.
 */
export async function getTestPlaces(
  db: Db,
  tests: readonly TestCode[],
): Promise<Partial<Record<TestCode, PlaceGroup>>> {
  if (tests.length === 0) return {};
  const rows = await testPlacesQuery(db, tests);
  const best: Partial<Record<TestCode, PlaceGroup>> = {};
  for (const row of rows) {
    const group = placeGroup(row);
    const now = best[row.test];
    if (now === undefined || PLACE_ORDER.indexOf(group) < PLACE_ORDER.indexOf(now)) {
      best[row.test] = group;
    }
  }
  return best;
}
