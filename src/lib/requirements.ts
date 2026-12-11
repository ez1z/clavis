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

/** The requirements with the other tests in the page language, when they're translated. */
export function localRequirements(
  requirements: ProgramRequirements,
  translated: { text: string; fallback: boolean } | null,
): ProgramRequirements {
  if (!translated || translated.fallback) return requirements;
  const otherTests = parseOtherTests(translated.text);
  return otherTests.length > 0 ? { ...requirements, otherTests } : requirements;
}
