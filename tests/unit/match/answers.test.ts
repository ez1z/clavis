import { describe, expect, it } from 'vitest';
import {
  activitiesOn,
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
import { pickedValues, questionFor } from '../../../src/lib/match/questions.ts';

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
  it('known-major path is 11 steps, not-sure path is 13', () => {
    const known = step(fresh, 'know', { knowsMajor: 'yes' });
    const unsure = step(fresh, 'know', { knowsMajor: 'no' });
    expect(stepsFor(known)).toHaveLength(11);
    expect(stepsFor(known)).toContain('majors');
    expect(stepsFor(known)).not.toContain('subjects');
    expect(stepsFor(known)).not.toContain('activities_1');
    expect(stepsFor(known)).not.toContain('activities_2');
    expect(stepsFor(unsure)).toHaveLength(13);
    expect(stepsFor(unsure)).toEqual(
      expect.arrayContaining(['subjects', 'activities_1', 'activities_2']),
    );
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

  it('activities steps save per page, remove emptied rows, clear old work, and reject bad input', () => {
    expect(questionFor('activities_1')).toEqual({
      kind: 'activities',
      activities: activitiesOn('activities_1'),
    });
    expect(questionFor('activities_2')).toEqual({
      kind: 'activities',
      activities: activitiesOn('activities_2'),
    });
    expect(pickedValues('activities_1', fresh)).toEqual([]);
    expect(pickedValues('activities_2', fresh)).toEqual([]);

    expect(errorsOf(fresh, 'activities_1', {})).toEqual({ activities: 'match.error.pickOne' });
    expect(errorsOf(fresh, 'activities_1', { a_sell: 'sure' })).toEqual({
      activities: 'match.error.choice',
    });
    expect(errorsOf(fresh, 'activities_1', { a_sell: 'yes', a_program: 'nope' })).toEqual({
      activities: 'match.error.choice',
    });

    const withOldWork: Draft = { ...fresh, work: ['care'] };
    const p1 = step(withOldWork, 'activities_1', { a_sell: 'yes', a_program: 'no' });
    expect(p1.activities).toEqual({ sell: 'yes', program: 'no' });
    expect(p1.work).toEqual([]);

    const p2 = step(p1, 'activities_2', { a_ledger: 'maybe', a_bug: 'yes' });
    expect(p2.activities).toEqual({ sell: 'yes', program: 'no', ledger: 'maybe', bug: 'yes' });

    // Updating page 1 keeps page 2's replies and removes an emptied row.
    const edited = step(p2, 'activities_1', { a_program: 'yes' });
    expect(edited.activities).toEqual({ program: 'yes', ledger: 'maybe', bug: 'yes' });
    expect('sell' in (edited.activities ?? {})).toBe(false);
  });

  it('switching knowsMajor clears the other branch', () => {
    const unsure = step(step(fresh, 'know', { knowsMajor: 'no' }), 'subjects', {
      subjects: ['maths'],
    });
    const withActivities = step(unsure, 'activities_1', { a_program: 'yes' });
    const known = step({ ...withActivities, work: ['build'] }, 'know', { knowsMajor: 'yes' });
    expect(known).toMatchObject({ knowsMajor: true, subjects: [], work: [] });
    expect('activities' in known).toBe(false);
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

  it('budget steps; more remembers budgetMore and round-trips through storage and pickedValues', () => {
    const fixed = step(fresh, 'budget', { budget: '15000' });
    expect(fixed.budgetUsd).toBe(15000);
    expect('budgetMore' in fixed).toBe(false);
    expect(pickedValues('budget', fixed)).toEqual(['15000']);

    const more = step(fixed, 'budget', { budget: 'more' });
    expect(more.budgetUsd).toBeNull();
    expect(more.budgetMore).toBe(true);
    expect(pickedValues('budget', more)).toEqual(['more']);
    const stored = readStored(more);
    expect(stored?.budgetUsd).toBeNull();
    expect(stored?.budgetMore).toBe(true);
    expect(stored ? pickedValues('budget', stored) : []).toEqual(['more']);

    const unsure = step(more, 'budget', { budget: 'unsure' });
    expect(unsure.budgetUsd).toBeNull();
    expect('budgetMore' in unsure).toBe(false);
    expect(pickedValues('budget', unsure)).toEqual(['unsure']);

    const backToFixed = step(more, 'budget', { budget: '10000' });
    expect(backToFixed.budgetUsd).toBe(10000);
    expect('budgetMore' in backToFixed).toBe(false);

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
    // Unknown activity id or reply is refused.
    expect(readStored({ version: 2, role: 'student', activities: { bogus: 'yes' } })).toBeNull();
    expect(readStored({ version: 2, role: 'student', activities: { sell: 'sure' } })).toBeNull();
    expect(readStored({ version: 2, role: 'student', budgetMore: false })).toBeNull();
    expect(readStored({ version: 2, role: 'student', activities: { sell: 'yes' } })).toMatchObject({
      activities: { sell: 'yes' },
    });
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
    expect(nextStep(unsure, 'subjects')).toBe('activities_1');
    expect(nextStep(unsure, 'activities_1')).toBe('activities_2');
    expect(nextStep(unsure, 'activities_2')).toBe('countries');
    expect(nextStep(known, 'priorities')).toBe('results');
    expect(previousStep(known, 'countries')).toBe('majors');
    expect(previousStep(unsure, 'countries')).toBe('activities_2');
    expect(previousStep(known, 'start')).toBe('start-screen');
    // A step off the path (an old link): the next one on it.
    expect(nextStep(known, 'subjects')).toBe('countries');
  });

  it('firstMissingStep finds the first unanswered required step, and accepts old work answers', () => {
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

    // Answering only page 1 leaves page 2 missing.
    const sub = step(unsure, 'subjects', { subjects: ['biology'] });
    expect(firstMissingStep(sub)).toBe('activities_1');
    const p1 = step(sub, 'activities_1', { a_patient: 'yes' });
    expect(firstMissingStep(p1)).toBe('activities_2');
    const p2 = step(p1, 'activities_2', { a_body: 'yes' });
    expect(firstMissingStep(p2)).toBeNull();
    expect(isComplete(p2)).toBe(true);

    // Saved answers from before this change (work without activities) stay complete.
    const legacy: Draft = { ...sub, work: ['care'] };
    expect(firstMissingStep(legacy)).toBeNull();
    expect(isComplete(legacy)).toBe(true);
  });
});
