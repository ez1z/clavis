import { describe, expect, it } from 'vitest';
import { localRequirements, otherTestsText, parseOtherTests } from '../../src/lib/requirements.ts';

const base = {
  ieltsMin: null,
  toeflMin: null,
  duolingoMin: null,
  satMin: null,
  gradeMin5: null,
  otherTests: [{ name: 'Russian language', min: 'B1' }],
  documents: [],
};

describe('other tests in the page language', () => {
  it('reads and writes "name: minimum" lines', () => {
    const tests = parseOtherTests(
      'Русский язык: B1, собеседование: онлайн\n\nВступительный экзамен',
    );
    expect(tests).toEqual([
      { name: 'Русский язык', min: 'B1, собеседование: онлайн' },
      { name: 'Вступительный экзамен', min: null },
    ]);
    expect(otherTestsText(tests)).toBe(
      'Русский язык: B1, собеседование: онлайн\nВступительный экзамен',
    );
  });

  it('uses a translation, and keeps English when there is none or it is only a fallback', () => {
    expect(localRequirements(base, { text: 'Rus dili: B1', fallback: false }).otherTests).toEqual([
      { name: 'Rus dili', min: 'B1' },
    ]);
    expect(localRequirements(base, null)).toBe(base);
    expect(localRequirements(base, { text: 'Russian language: B1', fallback: true })).toBe(base);
    expect(localRequirements(base, { text: '  ', fallback: false })).toBe(base);
  });
});
