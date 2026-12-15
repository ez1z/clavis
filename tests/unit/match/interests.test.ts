import { describe, expect, it } from 'vitest';
import { FIELDS, type Field } from '../../../src/lib/db/values.ts';
import { suggestMajors } from '../../../src/lib/match/interests.ts';

const all: ReadonlySet<Field> = new Set(FIELDS);

describe('suggesting majors', () => {
  it('maths + computers + "Solve problems with computers" suggests computing first', () => {
    const [first] = suggestMajors(['maths', 'computers'], ['computing'], all);
    expect(first).toMatchObject({ field: 'computing', points: 8 });
  });

  it('biology + care suggests medicine first', () => {
    const majors = suggestMajors(['biology'], ['care'], all);
    expect(majors[0]).toMatchObject({ field: 'medicine', points: 6 });
    expect(majors).toHaveLength(3);
  });

  it('ties follow FIELDS order', () => {
    // languages: education 2, then social_sciences, law and arts 1 each.
    expect(suggestMajors(['languages'], [], all).map((m) => m.field)).toEqual([
      'education',
      'law',
      'social_sciences',
    ]);
  });

  it('skips fields with no programs', () => {
    const noMedicine = new Set(FIELDS.filter((f) => f !== 'medicine'));
    const majors = suggestMajors(['biology', 'chemistry'], ['care'], noMedicine);
    expect(majors.map((m) => m.field)).not.toContain('medicine');
    expect(majors[0]?.field).toBe('sciences');
  });

  it('because lists the strongest answers', () => {
    const [computing] = suggestMajors(['maths', 'computers'], ['computing'], all);
    // computers 3 and computing 3 beat maths 2; equal points keep the answers' order.
    expect(computing?.because).toEqual(['computers', 'computing']);
    const [arts] = suggestMajors(['art'], [], all);
    expect(arts?.because).toEqual(['art']);
  });

  it('no answers gives no suggestions', () => {
    expect(suggestMajors([], [], all)).toEqual([]);
    expect(suggestMajors(['art'], [], new Set())).toEqual([]);
  });
});
