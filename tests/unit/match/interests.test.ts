import { describe, expect, it } from 'vitest';
import { FIELDS, type Field } from '../../../src/lib/db/values.ts';
import {
  ACTIVITIES,
  SUBJECTS,
  type Activity,
  type Reply,
  type Subject,
  type WorkKind,
} from '../../../src/lib/match/draft.ts';
import { ACTIVITY_FIELDS, suggestMajors } from '../../../src/lib/match/interests.ts';
import { MAX_MAJORS } from '../../../src/lib/match/tuning.ts';

const all: ReadonlySet<Field> = new Set(FIELDS);
const ans = (
  subjects: Subject[] = [],
  activities?: Partial<Record<Activity, Reply>>,
  work: WorkKind[] = [],
) => ({ subjects, work, ...(activities !== undefined ? { activities } : {}) });

describe('suggesting majors', () => {
  it('every field has the same activity maximum (6) and subject maximum (3)', () => {
    for (const field of FIELDS) {
      const ownActivities: Partial<Record<Activity, Reply>> = {};
      for (const id of ACTIVITIES) {
        const [main, related] = ACTIVITY_FIELDS[id];
        if (main === field || related === field) ownActivities[id] = 'yes';
      }
      const byAct = suggestMajors(ans([], ownActivities), new Set([field]));
      expect(byAct).toEqual([expect.objectContaining({ field, points: 6, tied: false })]);
    }
    // Every field reaches 6 when all 20 activities are "yes".
    const allYes = Object.fromEntries(ACTIVITIES.map((id) => [id, 'yes' as const]));
    for (const field of FIELDS) {
      expect(suggestMajors(ans([], allYes), new Set([field]))[0]?.points).toBe(6);
    }
    // Every field reaches 3 from its best 1-3 subjects.
    for (const field of FIELDS) {
      const rankedSubjects = [...SUBJECTS]
        .map((s) => ({
          s,
          pts: suggestMajors(ans([s]), new Set([field]))[0]?.points ?? 0,
        }))
        .filter((x) => x.pts > 0)
        .sort((a, b) => b.pts - a.pts)
        .slice(0, 3)
        .map((x) => x.s);
      expect(suggestMajors(ans(rankedSubjects), new Set([field]))[0]?.points).toBe(3);
    }
  });

  it('every field comes first at least once across all 1-3 subject picks and all yes activity pairs', () => {
    const subjectCombos: Subject[][] = [];
    for (const [i, s1] of SUBJECTS.entries()) {
      subjectCombos.push([s1]);
      for (const [j, s2] of SUBJECTS.entries()) {
        if (j <= i) continue;
        subjectCombos.push([s1, s2]);
        for (const [k, s3] of SUBJECTS.entries()) {
          if (k <= j) continue;
          subjectCombos.push([s1, s2, s3]);
        }
      }
    }
    const firstCounts = new Map<Field, number>(FIELDS.map((f) => [f, 0]));
    for (const [a, act1] of ACTIVITIES.entries()) {
      for (const [b, act2] of ACTIVITIES.entries()) {
        if (b <= a) continue;
        const activities: Partial<Record<Activity, Reply>> = { [act1]: 'yes', [act2]: 'yes' };
        for (const subjects of subjectCombos) {
          const [top] = suggestMajors(ans(subjects, activities), all);
          if (top) firstCounts.set(top.field, (firstCounts.get(top.field) ?? 0) + 1);
        }
      }
    }
    for (const field of FIELDS) {
      expect(firstCounts.get(field), `${field} should come first at least once`).toBeGreaterThan(0);
    }
  });

  it('a "no" reply lowers a field', () => {
    const positive = suggestMajors(ans(['biology'], { patient: 'yes' }), all);
    const lowered = suggestMajors(ans(['biology'], { patient: 'yes', body: 'no' }), all);
    const posMed = positive.find((m) => m.field === 'medicine')?.points ?? 0;
    const lowMed = lowered.find((m) => m.field === 'medicine')?.points ?? 0;
    expect(posMed - lowMed).toBeCloseTo(2);
    // Cancel out completely.
    expect(
      suggestMajors(ans([], { sell: 'yes', ledger: 'no' }), all).map((m) => m.field),
    ).not.toContain('business');
  });

  it('includes a tie at the cutoff up to MAX_MAJORS rather than cutting by list order', () => {
    // architecture = 3, business = 2, law = 2, arts = 2, others = 1.
    const majors = suggestMajors(
      ans([], { sell: 'yes', debate: 'yes', draw: 'yes', house: 'yes' }),
      all,
    );
    expect(majors.map((m) => [m.field, m.points, m.tied])).toEqual([
      ['architecture', 3, false],
      ['business', 2, true],
      ['law', 2, true],
      ['arts', 2, true],
    ]);

    // When including the tied group would pass MAX_MAJORS (5), cut that tied group out.
    const page1Yes = Object.fromEntries(ACTIVITIES.slice(0, 10).map((id) => [id, 'yes' as const]));
    // education = 4, eight fields = 3, arts = 2.
    const cut = suggestMajors(ans([], page1Yes), all);
    expect(cut.map((m) => [m.field, m.points, m.tied])).toEqual([['education', 4, false]]);

    // When cutting the tied group would leave nothing, keep the first MAX_MAJORS.
    const allYes = Object.fromEntries(ACTIVITIES.map((id) => [id, 'yes' as const]));
    const capped = suggestMajors(ans([], allYes), all);
    expect(capped).toHaveLength(MAX_MAJORS);
    expect(capped.every((m) => m.points === 6 && m.tied)).toBe(true);
  });

  it('all 20 replies yes with no subjects gives at most 5 majors, all tied', () => {
    const allYes = Object.fromEntries(ACTIVITIES.map((id) => [id, 'yes' as const]));
    const capped = suggestMajors(ans([], allYes), all);
    expect(capped.length).toBeGreaterThan(0);
    expect(capped.length).toBeLessThanOrEqual(MAX_MAJORS);
    expect(capped.every((m) => m.points === 6 && m.tied)).toBe(true);
  });

  it('all-no with no matching subject or with maths gives [] without throwing', () => {
    const allNo = Object.fromEntries(ACTIVITIES.map((id) => [id, 'no' as const]));
    expect(suggestMajors(ans([], allNo), all)).toEqual([]);
    expect(suggestMajors(ans(['maths'], allNo), all)).toEqual([]);
    expect(
      suggestMajors(
        ans(['biology'], { patient: 'no', body: 'no', experiment: 'no', nature: 'no' }),
        all,
      ),
    ).toEqual([]);
  });

  it('old work answers still suggest when activities are absent or empty', () => {
    const [first] = suggestMajors(ans(['maths', 'computers'], undefined, ['computing']), all);
    expect(first).toMatchObject({
      field: 'computing',
      points: 9,
      because: ['computing', 'computers'],
      tied: false,
    });
    const legacyEmpty = suggestMajors(ans(['biology'], {}, ['care']), all);
    expect(legacyEmpty[0]).toMatchObject({ field: 'medicine', points: 6.3, tied: false });
    // Once any activity is answered, old work answers are ignored.
    const withAct = suggestMajors(ans([], { draw: 'yes' }, ['care']), all);
    expect(withAct.map((m) => m.field)).toEqual(['arts', 'architecture']);
  });

  it('skips fields with no programs', () => {
    const noMedicine = new Set(FIELDS.filter((f) => f !== 'medicine'));
    const majors = suggestMajors(
      ans(['biology', 'chemistry'], { patient: 'yes', body: 'yes' }),
      noMedicine,
    );
    expect(majors.map((m) => m.field)).not.toContain('medicine');
    expect(majors[0]?.field).toBe('sciences');
  });

  it('because lists strongest positive answers in normalised units (subjects before activities)', () => {
    // engineering: maths = 3 * 2 / 6 = 1, bug (related) = 1 -> equal, subject first.
    const [eng] = suggestMajors(ans(['maths'], { bug: 'yes' }), new Set<Field>(['engineering']));
    expect(eng?.because).toEqual(['maths', 'bug']);
    const [arts] = suggestMajors(ans(['art'], { draw: 'yes' }), new Set<Field>(['arts']));
    // draw = 2, art = 3 * 3 / 6 = 1.5 -> draw first.
    expect(arts?.because).toEqual(['draw', 'art']);
  });

  it('no answers gives no suggestions', () => {
    expect(suggestMajors(ans(), all)).toEqual([]);
    expect(suggestMajors(ans(['art']), new Set())).toEqual([]);
  });
});
