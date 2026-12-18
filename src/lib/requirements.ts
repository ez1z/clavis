/**
 * A program's "other tests" as text, one per line: "SAT: 1200". English is kept in
 * `programs.requirements`; Turkmen and Russian lines are kept as `other_tests` translations.
 */
import type { ProgramRequirements } from './db/schema.ts';

type OtherTests = ProgramRequirements['otherTests'];

/** "SAT: 1200" per line ⇄ { name, min }. */
export function parseOtherTests(value: string): OtherTests {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name = '', ...rest] = line.split(':');
      const min = rest.join(':').trim();
      return { name: name.trim(), min: min || null };
    });
}

export function otherTestsText(tests: OtherTests): string {
  return tests.map((t) => (t.min ? `${t.name}: ${t.min}` : t.name)).join('\n');
}

const MINIMUM_KEYS = ['toeflMin', 'duolingoMin', 'satMin', 'gradeMin5'] as const;

/**
 * Requirements saved before migration 0014 may lack the four minimums; they
 * read as null ("none or not confirmed"). Complete rows are returned as they are.
 */
export function withMinimums(
  requirements: Omit<ProgramRequirements, (typeof MINIMUM_KEYS)[number]> &
    Partial<ProgramRequirements>,
): ProgramRequirements {
  if (MINIMUM_KEYS.every((key) => key in requirements)) {
    return requirements as ProgramRequirements;
  }
  return {
    ...requirements,
    toeflMin: requirements.toeflMin ?? null,
    duolingoMin: requirements.duolingoMin ?? null,
    satMin: requirements.satMin ?? null,
    gradeMin5: requirements.gradeMin5 ?? null,
  };
}

export type MinimumTest = 'toefl' | 'duolingo' | 'sat' | 'grade';

/** The set minimums, in the order the program page lists them. */
export function minimumLines(r: ProgramRequirements): { test: MinimumTest; min: number }[] {
  const lines: [MinimumTest, number | null][] = [
    ['toefl', r.toeflMin],
    ['duolingo', r.duolingoMin],
    ['sat', r.satMin],
    ['grade', r.gradeMin5],
  ];
  return lines.flatMap(([test, min]) => (min === null ? [] : [{ test, min }]));
}

/** The requirements with the other tests in the page language, when they're translated. */
export function localRequirements(
  stored: ProgramRequirements,
  translated: { text: string; fallback: boolean } | null,
): ProgramRequirements {
  const requirements = withMinimums(stored);
  if (!translated || translated.fallback) return requirements;
  const otherTests = parseOtherTests(translated.text);
  return otherTests.length > 0 ? { ...requirements, otherTests } : requirements;
}

/** An English test by name, in any of the three page languages ("English test", "Iňlis dili", "Английский"). */
const ENGLISH_TEST = /\b(ielts|toefl|duolingo|pte|cambridge|muet)\b|english|iňlis|inlis|англ/i;

/**
 * Whether the program lists any English test: an IELTS, TOEFL or Duolingo minimum,
 * or another test line that names one (some ask for a test but publish no minimum).
 */
export function hasEnglishTest(r: ProgramRequirements): boolean {
  return (
    r.ieltsMin !== null ||
    r.toeflMin !== null ||
    r.duolingoMin !== null ||
    r.otherTests.some((test) => ENGLISH_TEST.test(test.name) || ENGLISH_TEST.test(test.min ?? ''))
  );
}
