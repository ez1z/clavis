/**
 * Test centres in /admin/tests: where a student in Turkmenistan can take each
 * test, with its fee, results time and dates. A centre's dates are typed one a
 * line; saving keeps the ids of dates that stay (reminders already sent for a
 * date are logged against its id).
 */
import { and, asc, eq, inArray, notInArray } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import type { Lang } from '../../i18n/index.ts';
import type { Translate } from '../../i18n/index.ts';
import type { Db } from '../db/client.ts';
import { testCentres, testDates } from '../db/schema.ts';
import { TEST_CODES, TEST_MODES, type TestCode, type TestMode } from '../db/values.ts';
import { isCurrencyCode } from '../format.ts';
import { parseSittings, sittingsText, type SittingInput } from '../tests.ts';
import { auditInsert, diffOf } from './audit.ts';
import {
  flag,
  isDate,
  isHttpUrl,
  lastCheckedOnSave,
  optionalInt,
  text,
  translated,
  type FormErrors,
  type FormValues,
  type Section,
} from './form.ts';
import {
  dbErrors,
  nextId,
  removeError,
  runBatch,
  type RemoveResult,
  type SaveResult,
} from './record-type.ts';

export interface TestCentreRow {
  id: number;
  test: TestCode;
  mode: TestMode;
  name: string;
  place: string | null;
  countryCode: string | null;
  published: boolean;
  lastChecked: string;
  dates: number;
}

export async function listTestCentres(db: Db): Promise<TestCentreRow[]> {
  const centres = await db
    .select()
    .from(testCentres)
    .orderBy(asc(testCentres.test), asc(testCentres.id));
  const counts = await db
    .select({ centreId: testDates.centreId })
    .from(testDates)
    .where(
      centres.length
        ? inArray(
            testDates.centreId,
            centres.map((c) => c.id),
          )
        : eq(testDates.centreId, -1),
    );
  return centres.map((c) => ({
    id: c.id,
    test: c.test,
    mode: c.mode,
    name: c.name,
    place: c.place,
    countryCode: c.countryCode,
    published: c.published,
    lastChecked: c.lastChecked,
    dates: counts.filter((d) => d.centreId === c.id).length,
  }));
}

export function emptyTestCentre(today: string): FormValues {
  return {
    test: 'ielts',
    mode: 'in_person',
    name: '',
    place: { en: '', tk: '', ru: '' },
    country_code: '',
    fee_amount: '',
    fee_currency: '',
    fee_from: false,
    results_days_min: '',
    results_days_max: '',
    note: { en: '', tk: '', ru: '' },
    dates: '',
    source_url: '',
    last_checked: today,
    published: false,
  };
}

export async function loadTestCentre(db: Db, id: number): Promise<FormValues | null> {
  const [c] = await db.select().from(testCentres).where(eq(testCentres.id, id)).limit(1);
  if (!c) return null;
  const dates = await db
    .select()
    .from(testDates)
    .where(eq(testDates.centreId, id))
    .orderBy(asc(testDates.testDate));
  return {
    test: c.test,
    mode: c.mode,
    name: c.name,
    place: { en: c.place ?? '', tk: c.placeTk ?? '', ru: c.placeRu ?? '' },
    country_code: c.countryCode ?? '',
    fee_amount: c.feeAmount === null ? '' : String(c.feeAmount),
    fee_currency: c.feeCurrency ?? '',
    fee_from: c.feeFrom,
    results_days_min: c.resultsDaysMin === null ? '' : String(c.resultsDaysMin),
    results_days_max: c.resultsDaysMax === null ? '' : String(c.resultsDaysMax),
    note: { en: c.noteEn ?? '', tk: c.noteTk ?? '', ru: c.noteRu ?? '' },
    dates: sittingsText(dates),
    source_url: c.sourceUrl ?? '',
    last_checked: c.lastChecked,
    published: c.published,
  };
}

export function testCentreSections(t: Translate): Section[] {
  return [
    {
      legend: 'admin.tests.section.place',
      fields: [
        {
          kind: 'select',
          name: 'test',
          label: 'admin.tests.test',
          options: TEST_CODES.map((code) => ({ value: code, label: t(`test.name.${code}`) })),
          required: true,
        },
        {
          kind: 'select',
          name: 'mode',
          label: 'admin.tests.mode',
          options: TEST_MODES.map((mode) => ({
            value: mode,
            label: t(`admin.tests.mode.${mode}`),
          })),
          required: true,
        },
        { kind: 'text', name: 'name', label: 'admin.tests.name', required: true },
        {
          kind: 'translated',
          name: 'place',
          label: 'admin.tests.place',
          hint: 'admin.tests.placeHint',
        },
        {
          kind: 'text',
          name: 'country_code',
          label: 'admin.tests.country',
          hint: 'admin.tests.countryHint',
          maxLength: 2,
        },
      ],
    },
    {
      legend: 'admin.tests.section.facts',
      fields: [
        { kind: 'number', name: 'fee_amount', label: 'admin.tests.feeAmount', min: 0, step: '1' },
        { kind: 'text', name: 'fee_currency', label: 'admin.tests.feeCurrency', maxLength: 3 },
        { kind: 'checkbox', name: 'fee_from', label: 'admin.tests.feeFrom' },
        { kind: 'number', name: 'results_days_min', label: 'admin.tests.resultsMin', min: 0 },
        { kind: 'number', name: 'results_days_max', label: 'admin.tests.resultsMax', min: 0 },
        { kind: 'translated', name: 'note', label: 'admin.tests.note', multiline: true, rows: 3 },
      ],
    },
    {
      legend: 'admin.tests.section.dates',
      fields: [
        {
          kind: 'textarea',
          name: 'dates',
          label: 'admin.tests.dates',
          hint: 'admin.tests.datesHint',
          rows: 8,
        },
      ],
    },
    {
      legend: 'admin.section.record',
      fields: [
        {
          kind: 'url',
          name: 'source_url',
          label: 'admin.field.sourceUrl',
          hint: 'admin.hint.sourceUrl',
        },
        {
          kind: 'date',
          name: 'last_checked',
          label: 'admin.field.lastChecked',
          hint: 'admin.hint.lastChecked',
        },
        { kind: 'checkbox', name: 'published', label: 'admin.field.published' },
      ],
    },
  ];
}

export interface ParsedTestCentre {
  values: FormValues;
  errors: FormErrors;
  save(db: Db, adminId: string, id: number | null, before: FormValues | null): Promise<SaveResult>;
}

const asTest = (value: string): TestCode | null =>
  (TEST_CODES as readonly string[]).includes(value) ? (value as TestCode) : null;
const asMode = (value: string): TestMode | null =>
  (TEST_MODES as readonly string[]).includes(value) ? (value as TestMode) : null;

export function parseTestCentre(form: FormData, today: string): ParsedTestCentre {
  const place = translated(form, 'place');
  const note = translated(form, 'note');
  const v = {
    test: text(form, 'test'),
    mode: text(form, 'mode'),
    name: text(form, 'name').slice(0, 200),
    country_code: text(form, 'country_code').toUpperCase(),
    fee_amount: text(form, 'fee_amount'),
    fee_currency: text(form, 'fee_currency').toUpperCase(),
    fee_from: flag(form, 'fee_from'),
    results_days_min: text(form, 'results_days_min'),
    results_days_max: text(form, 'results_days_max'),
    dates: text(form, 'dates'),
    source_url: text(form, 'source_url'),
    last_checked: lastCheckedOnSave(form, today),
    published: flag(form, 'published'),
  };
  const values: FormValues = { ...v, place, note };
  const errors: FormErrors = {};

  const test = asTest(v.test);
  const mode = asMode(v.mode);
  if (!test) errors['test'] = { key: 'admin.error.choice' };
  if (!mode) errors['mode'] = { key: 'admin.error.choice' };
  if (!v.name) errors['name'] = { key: 'admin.error.required' };
  if (mode === 'in_person' && !place.en) errors['place'] = { key: 'admin.error.testPlace' };
  if (v.country_code && !/^[A-Z]{2}$/.test(v.country_code))
    errors['country_code'] = { key: 'admin.error.country' };

  const feeAmount = optionalInt(v.fee_amount, 0, 100_000_000);
  if (feeAmount === undefined) errors['fee_amount'] = { key: 'admin.error.number' };
  if (feeAmount !== null && feeAmount !== undefined && !isCurrencyCode(v.fee_currency))
    errors['fee_currency'] = { key: 'admin.error.currency' };
  if (feeAmount === null && v.fee_currency) errors['fee_amount'] = { key: 'admin.error.required' };

  const daysMin = optionalInt(v.results_days_min, 0, 365);
  const daysMax = optionalInt(v.results_days_max, 0, 365);
  if (daysMin === undefined) errors['results_days_min'] = { key: 'admin.error.resultsDays' };
  if (
    daysMax === undefined ||
    (typeof daysMin === 'number' && typeof daysMax === 'number' && daysMax < daysMin)
  )
    errors['results_days_max'] = { key: 'admin.error.resultsDays' };

  const { sittings, badLine } = parseSittings(v.dates);
  if (badLine !== null)
    errors['dates'] = { key: 'admin.error.testDates', params: { line: String(badLine) } };

  if (v.source_url && !isHttpUrl(v.source_url)) errors['source_url'] = { key: 'admin.error.url' };
  if (v.published && !v.source_url)
    errors['source_url'] = { key: 'admin.error.publishNeedsSource' };
  if (!isDate(v.last_checked)) errors['last_checked'] = { key: 'admin.error.date' };

  return {
    values,
    errors,
    async save(db, adminId, id, before) {
      if (!test || !mode) return { ok: false, errors };
      const recordId = id ?? (await nextId(db, testCentres));
      // Only a shortest: that is both ends. Only a longest: "within" that.
      const min = typeof daysMin === 'number' ? daysMin : null;
      const max = typeof daysMax === 'number' ? daysMax : min;
      const row = {
        test,
        mode,
        name: v.name,
        place: place.en || null,
        placeTk: place.tk || null,
        placeRu: place.ru || null,
        countryCode: v.country_code || null,
        feeAmount: feeAmount ?? null,
        feeCurrency: feeAmount === null || feeAmount === undefined ? null : v.fee_currency,
        feeFrom: feeAmount === null || feeAmount === undefined ? false : v.fee_from,
        resultsDaysMin: min,
        resultsDaysMax: max,
        noteEn: note.en || null,
        noteTk: note.tk || null,
        noteRu: note.ru || null,
        sourceUrl: v.source_url || null,
        lastChecked: v.last_checked,
        published: v.published,
      };
      try {
        await runBatch(db, [
          id === null
            ? db.insert(testCentres).values({ id: recordId, ...row })
            : db.update(testCentres).set(row).where(eq(testCentres.id, id)),
          ...sittingStatements(db, recordId, sittings),
          auditInsert(db, {
            adminId,
            action: id === null ? 'create' : 'update',
            entityType: 'test_centre',
            entityId: recordId,
            diff: diffOf(before, values),
          }),
        ]);
        return { ok: true, id: recordId };
      } catch (error) {
        return { ok: false, errors: dbErrors(error) };
      }
    },
  };
}

/** Removes dates no longer listed and upserts the rest, keeping their ids. */
export function sittingStatements(
  db: Db,
  centreId: number,
  sittings: readonly SittingInput[],
): BatchItem<'sqlite'>[] {
  const listed = sittings.map((s) => s.testDate);
  return [
    db
      .delete(testDates)
      .where(
        listed.length
          ? and(eq(testDates.centreId, centreId), notInArray(testDates.testDate, listed))
          : eq(testDates.centreId, centreId),
      ),
    ...sittings.map((s) =>
      db
        .insert(testDates)
        .values({ centreId, ...s })
        .onConflictDoUpdate({
          target: [testDates.centreId, testDates.testDate],
          set: { registrationCloses: s.registrationCloses, resultsDate: s.resultsDate },
        }),
    ),
  ];
}

export async function removeTestCentre(db: Db, adminId: string, id: number): Promise<RemoveResult> {
  try {
    await runBatch(db, [
      db.delete(testCentres).where(eq(testCentres.id, id)),
      auditInsert(db, { adminId, action: 'delete', entityType: 'test_centre', entityId: id }),
    ]);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: removeError(error) };
  }
}

export function testCentrePath(values: FormValues, lang: Lang): string | null {
  return values['published'] === true && typeof values['test'] === 'string'
    ? `/${lang}/tests/${values['test']}`
    : null;
}
