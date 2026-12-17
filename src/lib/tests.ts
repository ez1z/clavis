/**
 * Admission tests and where a student in Turkmenistan can sit them
 * (`test_centres`, `test_dates`). Pure helpers; the queries are in test-centres.ts.
 */
import type { ProgramRequirements } from './db/schema.ts';
import { TEST_CODES, type TestCode } from './db/values.ts';
import { withMinimums } from './requirements.ts';

/** A program's "other test" name → its test, when it is one we have a page for. */
export function otherTestCode(name: string): TestCode | null {
  const n = name.toLowerCase();
  if (/\bielts\b/.test(n)) return 'ielts';
  // TOEFL Essentials and the old paper test are other tests.
  if (/\btoefl\b/.test(n)) return /essentials|pbt/.test(n) ? null : 'toefl';
  if (/duolingo/.test(n)) return 'duolingo';
  if (/\bsat\b/.test(n)) return 'sat';
  if (/\bpte\b/.test(n)) return 'pte';
  if (/y[öo]s\b/.test(n)) return 'yos';
  if (/\bmuet\b/.test(n)) return 'muet';
  if (/trki|torfl|трки|russian language/.test(n)) return 'trki';
  return null;
}

/** The tests a program asks for, in page order, each once. */
export function requiredTests(stored: ProgramRequirements): TestCode[] {
  const r = withMinimums(stored);
  const found = new Set<TestCode>();
  if (r.ieltsMin !== null) found.add('ielts');
  if (r.toeflMin !== null) found.add('toefl');
  if (r.duolingoMin !== null) found.add('duolingo');
  if (r.satMin !== null) found.add('sat');
  for (const test of r.otherTests) {
    const code = otherTestCode(test.name);
    if (code) found.add(code);
  }
  return TEST_CODES.filter((code) => found.has(code));
}

/** The test a pre-filled tracker task is for (`ielts:6.5`, `test:SAT:1200`), if any. */
export function taskTestCode(code: string | null): TestCode | null {
  if (!code) return null;
  const [kind, name = ''] = code.split(':');
  if (kind === 'ielts') return 'ielts';
  if (kind === 'test') return otherTestCode(name);
  return null;
}

export function isTestCode(value: string): value is TestCode {
  return (TEST_CODES as readonly string[]).includes(value);
}

/** Where a centre is, from a Turkmen student's point of view. */
export type PlaceGroup = 'turkmenistan' | 'online' | 'abroad';

export function placeGroup(centre: { mode: string; countryCode: string | null }): PlaceGroup {
  if (centre.mode === 'online') return 'online';
  return centre.countryCode === 'TM' ? 'turkmenistan' : 'abroad';
}

export const PLACE_ORDER: readonly PlaceGroup[] = ['turkmenistan', 'online', 'abroad'];

export interface SittingInput {
  testDate: string;
  registrationCloses: string | null;
  resultsDate: string | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * Sittings typed one a line: "test date | registration closes | results date".
 * The last two may be left out or written "-" (not confirmed).
 */
export function parseSittings(value: string): { sittings: SittingInput[]; badLine: number | null } {
  const sittings: SittingInput[] = [];
  const lines = value.split(/\r?\n/);
  for (const [i, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line) continue;
    const [testDate = '', closes = '', results = '', ...rest] = line
      .split('|')
      .map((part) => part.trim());
    const optional = (v: string) => (v === '' || v === '-' ? null : v);
    const registrationCloses = optional(closes);
    const resultsDate = optional(results);
    const ok =
      rest.length === 0 &&
      isRealDate(testDate) &&
      (registrationCloses === null ||
        (isRealDate(registrationCloses) && registrationCloses <= testDate)) &&
      (resultsDate === null || (isRealDate(resultsDate) && resultsDate >= testDate)) &&
      !sittings.some((s) => s.testDate === testDate);
    if (!ok) return { sittings: [], badLine: i + 1 };
    sittings.push({ testDate, registrationCloses, resultsDate });
  }
  sittings.sort((a, b) => a.testDate.localeCompare(b.testDate));
  return { sittings, badLine: null };
}

export function sittingsText(sittings: readonly SittingInput[]): string {
  return sittings
    .map((s) =>
      [s.testDate, s.registrationCloses ?? '-', s.resultsDate ?? '-']
        .join(' | ')
        .replace(/( \| -)+$/, ''),
    )
    .join('\n');
}

/**
 * The day results should be out: the sitting's own date, else the test date
 * plus the centre's longest results time; null when neither is known.
 */
export function resultsBy(
  sitting: { testDate: string; resultsDate: string | null },
  resultsDaysMax: number | null,
): string | null {
  if (sitting.resultsDate) return sitting.resultsDate;
  if (resultsDaysMax === null) return null;
  const d = new Date(`${sitting.testDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + resultsDaysMax);
  return d.toISOString().slice(0, 10);
}
