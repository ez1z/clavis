import { describe, expect, it } from 'vitest';
import {
  hasEnglishTest,
  localRequirements,
  minimumLines,
  otherTestsText,
  parseOtherTests,
  withMinimums,
} from '../../src/lib/requirements.ts';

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

describe('withMinimums', () => {
  it('reads rows saved before the minimums existed as null', () => {
    expect(withMinimums({ ieltsMin: 6, otherTests: [], documents: [] })).toEqual({
      ieltsMin: 6,
      toeflMin: null,
      duolingoMin: null,
      satMin: null,
      gradeMin5: null,
      otherTests: [],
      documents: [],
    });
  });

  it('keeps minimums that are set', () => {
    expect(withMinimums({ ...base, satMin: 1200, gradeMin5: 4.5 })).toMatchObject({
      satMin: 1200,
      gradeMin5: 4.5,
      toeflMin: null,
    });
  });
});

describe('minimumLines', () => {
  it('lists TOEFL, Duolingo, SAT and grade minimums in a fixed order, only when set', () => {
    expect(minimumLines({ ...base, gradeMin5: 4.5, toeflMin: 80, satMin: 1200 })).toEqual([
      { test: 'toefl', min: 80 },
      { test: 'sat', min: 1200 },
      { test: 'grade', min: 4.5 },
    ]);
    expect(minimumLines(base)).toEqual([]);
  });
});

describe('whether an English test is listed', () => {
  const none = { ...base, otherTests: [] };
  it('counts IELTS, TOEFL and Duolingo minimums', () => {
    expect(hasEnglishTest(none)).toBe(false);
    expect(hasEnglishTest({ ...none, toeflMin: 80 })).toBe(true);
    expect(hasEnglishTest({ ...none, duolingoMin: 110 })).toBe(true);
  });
  it('counts a test line with no minimum, in any page language', () => {
    for (const name of ['English test', 'PTE', 'MUET', 'Iňlis dili synagy', 'Английский язык']) {
      expect(hasEnglishTest({ ...none, otherTests: [{ name, min: null }] })).toBe(true);
    }
    expect(
      hasEnglishTest({
        ...none,
        otherTests: [{ name: 'Accepted tests', min: 'TOEFL, IELTS or Duolingo; no minimum' }],
      }),
    ).toBe(true);
  });
  it('does not count other tests', () => {
    expect(hasEnglishTest(base)).toBe(false);
    expect(hasEnglishTest({ ...none, otherTests: [{ name: 'SAT or ACT', min: null }] })).toBe(
      false,
    );
  });
});
