import { describe, expect, it } from 'vitest';
import {
  applyStep,
  draftFromDevice,
  firstMissingStep,
  fromV1,
  isComplete,
  nextStep,
  previousStep,
  readStored,
  stepsFor,
  type Draft,
} from '../../../src/lib/match/answers.ts';

function form(fields: Record<string, string | string[]>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const v of Array.isArray(value) ? value : [value]) data.append(name, v);
  }
  return data;
}

const fresh: Draft = { version: 2, role: 'student' };

/** Applies a step that must succeed. */
function step(
  draft: Draft,
  slug: Parameters<typeof applyStep>[1],
  fields: Record<string, string | string[]>,
): Draft {
  const result = applyStep(draft, slug, form(fields));
  if (!('draft' in result)) throw new Error(`${slug}: ${JSON.stringify(result.errors)}`);
  return result.draft;
}

function errorsOf(
  draft: Draft,
  slug: Parameters<typeof applyStep>[1],
  fields: Record<string, string | string[]>,
) {
  const result = applyStep(draft, slug, form(fields));
  return 'errors' in result ? result.errors : {};
}

/** A complete known-major draft. */
function complete(): Draft {
  let d = step(fresh, 'start', { start: 'next_year' });
  d = step(d, 'know', { knowsMajor: 'yes' });
  d = step(d, 'majors', { fields: ['computing', 'engineering'] });
  d = step(d, 'countries', { countries: ['TR', 'HU'] });
  d = step(d, 'place', { place: 'big' });
  d = step(d, 'language', { languages: ['en'] });
  d = step(d, 'preyear', { preYear: 'if_needed' });
  d = step(d, 'budget', { budget: '10000' });
  d = step(d, 'scholarship', { scholarship: 'partial_ok' });
  return step(d, 'priorities', { priorities: ['cost', 'safety'] });
}

describe('match answers', () => {
  it('known-major path is 11 steps, not-sure path is 12', () => {
    const known = step(fresh, 'know', { knowsMajor: 'yes' });
    const unsure = step(fresh, 'know', { knowsMajor: 'no' });
    expect(stepsFor(known)).toHaveLength(11);
    expect(stepsFor(known)).toContain('majors');
    expect(stepsFor(known)).not.toContain('subjects');
    expect(stepsFor(unsure)).toHaveLength(12);
    expect(stepsFor(unsure)).toEqual(expect.arrayContaining(['subjects', 'work']));
    expect(stepsFor(unsure)).not.toContain('majors');
  });

  it('parses a decimal comma', () => {
    const d = step(fresh, 'scores', { grade5: '4,6', ielts: '6,5' });
    expect(d.grade5).toBe(4.6);
    expect(d.tests).toEqual({ ielts: 6.5 });
  });

  it('rejects out-of-range scores with a message key', () => {
    expect(errorsOf(fresh, 'scores', { ielts: '9.5' })).toEqual({ ielts: 'match.error.score' });
    expect(errorsOf(fresh, 'scores', { ielts: '6.3' })).toEqual({ ielts: 'match.error.score' });
    expect(errorsOf(fresh, 'scores', { toefl: '121' })).toEqual({ toefl: 'match.error.score' });
    expect(errorsOf(fresh, 'scores', { duolingo: '112' })).toEqual({
      duolingo: 'match.error.score',
    });
    expect(errorsOf(fresh, 'scores', { sat: '1205' })).toEqual({ sat: 'match.error.score' });
    expect(errorsOf(fresh, 'scores', { grade5: '5.5' })).toEqual({ grade5: 'match.error.score' });
    expect(errorsOf(fresh, 'scores', { grade5: 'abc' })).toEqual({ grade5: 'match.error.score' });
    // In range: Duolingo in steps of 5, SAT in steps of 10.
    expect(step(fresh, 'scores', { duolingo: '115', sat: '1280', toefl: '0' }).tests).toEqual({
      duolingo: 115,
      sat: 1280,
      toefl: 0,
    });
  });

  it('scores are optional; a test switched off is not kept, and the English level only counts without one', () => {
    const none = step({ ...fresh, tests: { ielts: 7 }, grade5: 4 }, 'scores', {});
    expect(none).toMatchObject({ tests: {}, grade5: null, englishLevel: null });
    // With the switches on the form, a typed score counts only when its switch is on.
    const off = step(fresh, 'scores', { toggles: '1', ielts: '6.5', has_sat: 'on', sat: '1300' });
    expect(off.tests).toEqual({ sat: 1300 });
    expect(step(fresh, 'scores', { englishLevel: 'good' }).englishLevel).toBe('good');
    expect(step(fresh, 'scores', { englishLevel: 'good', ielts: '6' }).englishLevel).toBeNull();
    expect(errorsOf(fresh, 'scores', { englishLevel: 'native' })).toEqual({
      englishLevel: 'match.error.choice',
    });
  });

  it('limits multi-selects', () => {
    expect(errorsOf(fresh, 'majors', { fields: ['computing', 'law', 'arts', 'medicine'] })).toEqual(
      { fields: 'match.error.tooMany' },
    );
    expect(errorsOf(fresh, 'majors', {})).toEqual({ fields: 'match.error.pickOne' });
    expect(errorsOf(fresh, 'majors', { fields: ['astrology'] })).toEqual({
      fields: 'match.error.choice',
    });
    expect(
      errorsOf(fresh, 'subjects', { subjects: ['maths', 'physics', 'art', 'history'] }),
    ).toEqual({ subjects: 'match.error.tooMany' });
    expect(errorsOf(fresh, 'work', { work: ['build', 'care', 'teach'] })).toEqual({
      work: 'match.error.tooMany',
    });
    expect(errorsOf(fresh, 'priorities', { priorities: ['cost', 'ministry', 'short'] })).toEqual({
      priorities: 'match.error.tooMany',
    });
    const thirteen = ['TR', 'HU', 'RU', 'GB', 'MY', 'CN', 'KR', 'DE', 'FR', 'IT', 'PL', 'CZ', 'JP'];
    expect(errorsOf(fresh, 'countries', { countries: thirteen })).toEqual({
      countries: 'match.error.tooMany',
    });
    // No priorities is a valid answer.
    expect(step(fresh, 'priorities', {}).priorities).toEqual([]);
  });

  it('switching knowsMajor clears the other branch', () => {
    const unsure = step(step(fresh, 'know', { knowsMajor: 'no' }), 'subjects', {
      subjects: ['maths'],
    });
    const withWork = step(unsure, 'work', { work: ['build'] });
    const known = step(withWork, 'know', { knowsMajor: 'yes' });
    expect(known).toMatchObject({ knowsMajor: true, subjects: [], work: [] });
    const withFields = step(known, 'majors', { fields: ['law'] });
    expect(step(withFields, 'know', { knowsMajor: 'no' })).toMatchObject({
      knowsMajor: false,
      fields: [],
    });
    expect(errorsOf(fresh, 'know', {})).toEqual({ knowsMajor: 'match.error.pickOne' });
  });

  it('anywhere clears picked countries', () => {
    expect(step(fresh, 'countries', { countries: ['tr', 'HU'] }).countries).toEqual(['TR', 'HU']);
    expect(step(fresh, 'countries', { countries: ['TR', 'any'] }).countries).toBe('any');
    expect(step(fresh, 'language', { languages: ['en', 'any'] }).languages).toEqual(['any']);
  });

  it('budget steps; more or not sure mean no limit', () => {
    expect(step(fresh, 'budget', { budget: '15000' }).budgetUsd).toBe(15000);
    expect(step(fresh, 'budget', { budget: 'more' }).budgetUsd).toBeNull();
    expect(step(fresh, 'budget', { budget: 'unsure' }).budgetUsd).toBeNull();
    expect(errorsOf(fresh, 'budget', { budget: '12345' })).toEqual({
      budget: 'match.error.choice',
    });
  });

  it('the start step keeps the role from the start screen', () => {
    expect(step(fresh, 'start', { start: 'this_year', role: 'parent' })).toMatchObject({
      role: 'parent',
      start: 'this_year',
    });
    expect(step({ ...fresh, role: 'parent' }, 'start', { start: 'unsure' }).role).toBe('parent');
  });

  it('fromV1 keeps countries, field, budget and IELTS', () => {
    const d = fromV1({
      countries: ['TR', 'RU'],
      field: 'computing',
      budgetPerYearUsd: 10000,
      englishTest: { name: 'IELTS', score: '6,5' },
    });
    expect(d).toMatchObject({
      version: 2,
      role: 'student',
      countries: ['TR', 'RU'],
      knowsMajor: true,
      fields: ['computing'],
      budgetUsd: 10000,
      tests: { ielts: 6.5 },
    });
    const empty = fromV1({ countries: [], field: null, budgetPerYearUsd: null, englishTest: null });
    expect(empty.countries).toBeUndefined();
    expect(empty.knowsMajor).toBeUndefined();
    expect(empty.budgetUsd).toBeUndefined();
    expect(empty.tests).toEqual({});
  });

  it('readStored accepts v1 and v2, rejects junk', () => {
    expect(readStored(complete())).toEqual(complete());
    expect(
      readStored({ countries: ['TR'], field: null, budgetPerYearUsd: null, englishTest: null }),
    ).toMatchObject({ version: 2, countries: ['TR'] });
    expect(readStored(null)).toBeNull();
    expect(readStored('quiz')).toBeNull();
    expect(readStored({ version: 2, role: 'teacher' })).toBeNull();
    expect(readStored({ version: 3, role: 'student' })).toBeNull();
    expect(readStored({ version: 2, role: 'student', grade5: 9 })).toBeNull();
  });

  it('answers on a device are read by shape, without Zod', () => {
    expect(draftFromDevice({ version: 2, role: 'parent', start: 'unsure' })).toMatchObject({
      role: 'parent',
      start: 'unsure',
      fields: [],
      tests: {},
    });
    expect(draftFromDevice({ version: 2, role: 'teacher' })).toBeNull();
    expect(
      draftFromDevice({
        countries: ['TR', 5],
        field: 'law',
        englishTest: { name: 'IELTS', score: '7' },
      }),
    ).toMatchObject({ countries: ['TR'], fields: ['law'], tests: { ielts: 7 } });
    expect(draftFromDevice('x')).toBeNull();
  });

  it('next/previous follow the path', () => {
    const known = step(fresh, 'know', { knowsMajor: 'yes' });
    const unsure = step(fresh, 'know', { knowsMajor: 'no' });
    expect(nextStep(known, 'know')).toBe('majors');
    expect(nextStep(unsure, 'know')).toBe('subjects');
    expect(nextStep(unsure, 'work')).toBe('countries');
    expect(nextStep(known, 'priorities')).toBe('results');
    expect(previousStep(known, 'countries')).toBe('majors');
    expect(previousStep(unsure, 'countries')).toBe('work');
    expect(previousStep(known, 'start')).toBe('start-screen');
    // A step off the path (an old link): the next one on it.
    expect(nextStep(known, 'subjects')).toBe('countries');
  });

  it('firstMissingStep finds the first unanswered required step', () => {
    expect(firstMissingStep(fresh)).toBe('start');
    const d = complete();
    expect(firstMissingStep(d)).toBeNull();
    expect(isComplete(d)).toBe(true);
    // Scores are optional and never "missing".
    expect(d.tests).toEqual({});
    const noPlace: Draft = { ...d };
    delete noPlace.place;
    expect(firstMissingStep(noPlace)).toBe('place');
    expect(isComplete(noPlace)).toBe(false);
    const unsure = step(d, 'know', { knowsMajor: 'no' });
    expect(firstMissingStep(unsure)).toBe('subjects');
  });
});
