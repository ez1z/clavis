import { describe, expect, it } from 'vitest';
import type { ProgramRequirements } from '../../../src/lib/db/schema.ts';
import { NO_CITY_FACTS, type ProgramCard } from '../../../src/lib/db/queries.ts';
import type { Competitiveness } from '../../../src/lib/db/values.ts';
import type { MatchAnswers } from '../../../src/lib/match/answers.ts';
import {
  academicBand,
  chanceFor,
  rankPrograms,
  type MatchCandidate,
} from '../../../src/lib/match/score.ts';

const TODAY = '2026-12-01';

interface Overrides {
  id?: number;
  name?: string;
  tuition?: number | null;
  firstYearUsd?: number | null;
  livingConfirmed?: boolean;
  durationYears?: number;
  preYearRequired?: 'yes' | 'no' | 'unknown';
  deadline?: string | null;
  ministry?: 'approved' | 'not_listed' | 'unchecked';
  ranking?: number | null;
  language?: string;
  level?: Competitiveness | null;
  requirements?: Partial<ProgramRequirements>;
  city?: Partial<MatchCandidate['city']>;
  scholarships?: MatchCandidate['scholarships'];
  pathways?: MatchCandidate['pathways'];
}

const sourced = <T>(value: T) => ({ value, sourceUrl: 'https://example.org', lastChecked: TODAY });

function candidate(o: Overrides = {}): MatchCandidate {
  const id = o.id ?? 1;
  const program = {
    id,
    slug: `program-${id}`,
    level: 'bachelor',
    name: { text: o.name ?? `Program ${id}`, fallback: false },
    field: 'computing',
    languageOfStudy: o.language ?? 'en',
    durationYears: o.durationYears ?? 4,
    tuitionPerYearUsd: o.tuition === undefined ? 5000 : o.tuition,
    tuitionAmount: null,
    tuitionCurrency: null,
    applicationDeadline: o.deadline ?? null,
    intakes: [9],
    preYearRequired: o.preYearRequired ?? 'no',
    directEntry: null,
    lastChecked: TODAY,
    sourceUrl: 'https://example.org/p',
    shortestTotalYears: null,
    provider: {
      type: 'university',
      id: id * 10,
      slug: `uni-${id}`,
      name: { text: `Uni ${id}`, fallback: false },
      city: 'City',
      countryCode: 'TR',
      countryName: { text: 'Türkiye', fallback: false },
      website: null,
      ministryStatus: o.ministry ?? 'unchecked',
      ranking: o.ranking ?? null,
    },
  } as ProgramCard;
  return {
    program,
    requirements: {
      ieltsMin: null,
      toeflMin: null,
      duolingoMin: null,
      satMin: null,
      gradeMin5: null,
      otherTests: [],
      documents: [],
      ...o.requirements,
    },
    competitiveness:
      o.level === null || o.level === undefined
        ? o.level === undefined
          ? {
              level: 'open',
              basis: 'Open admission',
              sourceUrl: 'https://example.org',
              lastChecked: TODAY,
            }
          : null
        : { level: o.level, basis: 'Demo', sourceUrl: 'https://example.org', lastChecked: TODAY },
    city: { ...NO_CITY_FACTS, ...o.city },
    firstYearUsd:
      o.firstYearUsd === undefined ? (o.tuition === undefined ? 5000 : o.tuition) : o.firstYearUsd,
    livingConfirmed: o.livingConfirmed ?? true,
    scholarships: o.scholarships ?? [],
    pathways: o.pathways ?? [],
  };
}

const answers = (o: Partial<MatchAnswers> = {}): MatchAnswers => ({
  version: 2,
  role: 'student',
  start: 'next_year',
  knowsMajor: true,
  fields: ['computing'],
  subjects: [],
  work: [],
  countries: 'any',
  place: 'any',
  languages: ['any'],
  tests: {},
  englishLevel: null,
  grade5: null,
  preYear: 'yes',
  budgetUsd: null,
  scholarship: 'no',
  priorities: [],
  ...o,
});

const rank = (cs: MatchCandidate[], a: Partial<MatchAnswers> = {}) =>
  rankPrograms(cs, answers(a), { today: TODAY, majors: [] });
const ids = (r: ReturnType<typeof rank>) => r.ranked.map((s) => s.candidate.program.id);

describe('academic band and chance', () => {
  it('bands from the grade or SAT', () => {
    expect(academicBand({ grade5: 4.6, tests: {} })).toBe('strong');
    expect(academicBand({ grade5: 3, tests: { sat: 1350 } })).toBe('strong');
    expect(academicBand({ grade5: 4.0, tests: {} })).toBe('solid');
    expect(academicBand({ grade5: null, tests: { sat: 1100 } })).toBe('solid');
    expect(academicBand({ grade5: 3.9, tests: { sat: 1000 } })).toBe('basic');
    expect(academicBand({ grade5: null, tests: { ielts: 7 } })).toBe('unknown');
  });

  it('a basic or solid profile never gets a very competitive program', () => {
    const mit = candidate({ level: 'very_competitive' });
    for (const grade5 of [3.8, 4.2]) {
      const r = rank([mit], { grade5 });
      expect(r.ranked).toEqual([]);
      expect(r.dropped.competitive).toBe(1);
    }
    expect(rank([mit], { grade5: 4.8 }).ranked[0]?.chance).toBe('ambitious');
  });

  it('competitive is good chance for solid, ambitious for basic', () => {
    expect(chanceFor('strong', 'competitive')).toBe('good');
    expect(chanceFor('solid', 'competitive')).toBe('good');
    expect(chanceFor('basic', 'competitive')).toBe('ambitious');
  });

  it('open is good chance for everyone', () => {
    for (const band of ['strong', 'solid', 'basic', 'unknown'] as const) {
      expect(chanceFor(band, 'open')).toBe('good');
    }
  });

  it('unset competitiveness is chance unknown with a warning', () => {
    expect(chanceFor('strong', null)).toBe('unknown');
    const [scored] = rank([candidate({ level: null })], { grade5: 4.9 }).ranked;
    expect(scored?.chance).toBe('unknown');
    expect(scored?.warnings).toContainEqual({ code: 'chance_unknown' });
  });

  it('unknown band treats very competitive as ambitious', () => {
    expect(chanceFor('unknown', 'very_competitive')).toBe('ambitious');
    expect(chanceFor('unknown', 'competitive')).toBe('ambitious');
  });
});

describe('hard exclusions', () => {
  it('over budget is dropped; unknown tuition stays, last in its tier, with cost_unknown', () => {
    const r = rank(
      [
        candidate({ id: 1, firstYearUsd: 12000 }),
        candidate({ id: 2, tuition: null, firstYearUsd: null, ministry: 'approved', ranking: 1 }),
        candidate({ id: 3, firstYearUsd: 9000 }),
      ],
      { budgetUsd: 10000 },
    );
    expect(ids(r)).toEqual([3, 2]);
    expect(r.dropped.budget).toBe(1);
    expect(r.ranked[1]?.warnings).toContainEqual({ code: 'cost_unknown' });
  });

  it('a published minimum the student misses drops the program; a missing minimum never does', () => {
    const strict = candidate({
      id: 1,
      requirements: { ieltsMin: 6.5, satMin: 1200, gradeMin5: 4.5 },
    });
    const none = candidate({ id: 2 });
    expect(ids(rank([strict, none], { tests: { ielts: 6 }, preYear: 'direct' }))).toEqual([2]);
    expect(ids(rank([strict, none], { tests: { ielts: 7, sat: 1100 } }))).toEqual([2]);
    expect(ids(rank([strict, none], { tests: { ielts: 7 }, grade5: 4.2 }))).toEqual([2]);
    // Scores the student didn't give are not a miss.
    expect(ids(rank([strict, none], { tests: { ielts: 7 } })).sort()).toEqual([1, 2]);
    const r = rank([strict], { tests: { ielts: 7 }, grade5: 4.2 });
    expect(r.dropped.requirement).toBe(1);
  });

  it('TOEFL 95 meets an IELTS 6.5 minimum via concordance', () => {
    const c = candidate({ requirements: { ieltsMin: 6.5 } });
    expect(rank([c], { tests: { toefl: 95 }, preYear: 'direct' }).ranked).toHaveLength(1);
    expect(rank([c], { tests: { toefl: 70 }, preYear: 'direct' }).ranked).toHaveLength(0);
    // A program's own TOEFL minimum is checked directly.
    const toefl = candidate({ requirements: { toeflMin: 90 } });
    expect(rank([toefl], { tests: { toefl: 95 }, preYear: 'direct' }).ranked).toHaveLength(1);
    expect(rank([toefl], { tests: { toefl: 85 }, preYear: 'direct' }).ranked).toHaveLength(0);
  });

  it('failing English with an allowed pathway shows the pathway path and total years', () => {
    const c = candidate({
      requirements: { ieltsMin: 6.5 },
      pathways: [
        { programId: 91, level: 'foundation', years: 1.5, ieltsMin: 5 },
        { programId: 92, level: 'language', years: 1, ieltsMin: null },
      ],
    });
    const [scored] = rank([c], { tests: { ielts: 5.5 }, preYear: 'if_needed' }).ranked;
    expect(scored?.path).toEqual({
      kind: 'pathway',
      preYearProgramId: 92,
      level: 'language',
      totalYears: 5,
    });
    expect(scored?.warnings).toContainEqual({ code: 'needs_pre_year' });
    // A pathway whose own minimum the student misses doesn't count.
    const hard = candidate({
      requirements: { ieltsMin: 6.5 },
      pathways: [{ programId: 91, level: 'foundation', years: 1, ieltsMin: 6 }],
    });
    expect(rank([hard], { tests: { ielts: 5.5 } }).dropped.requirement).toBe(1);
    // No English score yet is never a miss, for the pre-year either.
    const preRequired = candidate({
      preYearRequired: 'yes',
      requirements: { ieltsMin: 6.5 },
      pathways: [{ programId: 91, level: 'foundation', years: 1, ieltsMin: 5.5 }],
    });
    expect(rank([preRequired]).ranked[0]?.path).toMatchObject({
      kind: 'pathway',
      preYearProgramId: 91,
    });
  });

  it('prefer direct entry drops pre-year-required programs; if_needed ranks them after direct ones', () => {
    const pre = candidate({
      id: 1,
      preYearRequired: 'yes',
      ministry: 'approved',
      ranking: 5,
      pathways: [{ programId: 91, level: 'foundation', years: 1, ieltsMin: null }],
    });
    const direct = candidate({ id: 2 });
    const r = rank([pre, direct], { preYear: 'direct' });
    expect(ids(r)).toEqual([2]);
    expect(r.dropped.pre_year).toBe(1);
    const ifNeeded = rank([pre, direct], { preYear: 'if_needed', priorities: ['ranking'] });
    expect(ids(ifNeeded)).toEqual([2, 1]);
    expect(ifNeeded.ranked[1]?.path).toMatchObject({ kind: 'pathway', totalYears: 5 });
    // Happy with a pre-year: no penalty, the better-ranked one leads.
    expect(ids(rank([pre, direct], { preYear: 'yes', priorities: ['ranking'] }))).toEqual([1, 2]);
  });

  it('full funding only keeps programs with a full open-to-Turkmen scholarship', () => {
    const r = rank(
      [
        candidate({ id: 1, scholarships: [{ coverage: 'full', openToTurkmen: 'yes' }] }),
        candidate({ id: 2, scholarships: [{ coverage: 'partial', openToTurkmen: 'yes' }] }),
        candidate({ id: 3, scholarships: [{ coverage: 'full', openToTurkmen: 'unknown' }] }),
        candidate({ id: 4 }),
      ],
      { scholarship: 'full_only' },
    );
    expect(ids(r)).toEqual([1]);
    expect(r.dropped.funding).toBe(3);
  });

  it('this year drops passed deadlines; next year keeps them; deadline within 30 days warns', () => {
    const passed = candidate({ id: 1, deadline: '2026-11-20' });
    const soon = candidate({ id: 2, deadline: '2026-12-13' });
    const later = candidate({ id: 3, deadline: '2027-03-01' });
    const thisYear = rank([passed, soon, later], { start: 'this_year' });
    expect(ids(thisYear).sort()).toEqual([2, 3]);
    expect(thisYear.dropped.deadline).toBe(1);
    expect(thisYear.ranked.find((s) => s.candidate.program.id === 2)?.warnings).toContainEqual({
      code: 'deadline_soon',
      days: 12,
    });
    expect(rank([passed, soon, later], { start: 'next_year' }).ranked).toHaveLength(3);
    expect(rank([later]).ranked[0]?.warnings).not.toContainEqual(
      expect.objectContaining({ code: 'deadline_soon' }),
    );
  });
});

describe('ranking', () => {
  it('priorities weigh three times', () => {
    const cheap = candidate({ id: 1, firstYearUsd: 3000, ranking: 900 });
    const famous = candidate({ id: 2, firstYearUsd: 9000, ranking: 20 });
    expect(ids(rank([cheap, famous], { budgetUsd: 10000, priorities: ['cost'] }))).toEqual([1, 2]);
    expect(ids(rank([cheap, famous], { budgetUsd: 10000, priorities: ['ranking'] }))).toEqual([
      2, 1,
    ]);
  });

  it('unknown facts score zero, never a guess', () => {
    const unknown = candidate({ id: 1, level: null });
    const known = candidate({
      id: 2,
      level: null,
      city: { safety: sourced('medium' as const) },
    });
    const r = rank([unknown, known], { priorities: ['safety'] });
    expect(ids(r)).toEqual([2, 1]);
    // The only difference: medium safety (0.5) for the priority (×3). Unknown safety adds 0.
    const [first, second] = r.ranked;
    expect((first?.score ?? 0) - (second?.score ?? 0)).toBeCloseTo(1.5);
  });

  it('ties: Ministry-approved, then earlier deadline, then name', () => {
    const r = rank([
      candidate({
        id: 1,
        name: 'B',
        deadline: '2027-05-01',
        level: null,
        firstYearUsd: null,
        tuition: null,
      }),
      candidate({
        id: 2,
        name: 'A',
        deadline: '2027-05-01',
        level: null,
        firstYearUsd: null,
        tuition: null,
      }),
      candidate({
        id: 3,
        name: 'C',
        deadline: '2027-04-01',
        level: null,
        firstYearUsd: null,
        tuition: null,
      }),
      candidate({
        id: 4,
        name: 'D',
        deadline: null,
        level: null,
        firstYearUsd: null,
        tuition: null,
        ministry: 'approved',
      }),
    ]);
    expect(ids(r)).toEqual([4, 3, 2, 1]);
  });

  it('reasons are at most three and only confirmed facts', () => {
    const rich = candidate({
      firstYearUsd: 4000,
      scholarships: [{ coverage: 'partial', openToTurkmen: 'yes' }],
      requirements: { ieltsMin: 6 },
      city: {
        size: sourced('big' as const),
        safety: sourced('lower_concern' as const),
        turkmenStudents: sourced('many' as const),
      },
    });
    const [scored] = rank([rich], {
      budgetUsd: 10000,
      tests: { ielts: 7 },
      place: 'big',
      languages: ['en'],
      priorities: ['safety', 'turkmen'],
    }).ranked;
    expect(scored?.reasons).toEqual(['safety', 'turkmen', 'budget']);

    const bare = candidate({ preYearRequired: 'unknown', tuition: null, firstYearUsd: null });
    const [plain] = rank([bare], { budgetUsd: 10000, place: 'big', priorities: ['safety'] }).ranked;
    expect(plain?.reasons).toEqual([]);
  });

  it('budget vs budget_tuition depends on livingConfirmed', () => {
    const confirmed = candidate({ id: 1, firstYearUsd: 6000, livingConfirmed: true });
    const tuitionOnly = candidate({ id: 2, firstYearUsd: 6000, livingConfirmed: false });
    const r = rank([confirmed, tuitionOnly], { budgetUsd: 10000, priorities: ['cost'] });
    const byId = new Map(r.ranked.map((s) => [s.candidate.program.id, s]));
    expect(byId.get(1)?.reasons).toContain('budget');
    expect(byId.get(1)?.reasons).not.toContain('budget_tuition');
    expect(byId.get(2)?.reasons).toContain('budget_tuition');
    expect(byId.get(2)?.reasons).not.toContain('budget');
    expect(byId.get(2)?.reasons[0]).toBe('budget_tuition');
  });

  it('partial_ok vs no scholarship rank differently and gate the scholarship reason', () => {
    const funded = candidate({
      id: 1,
      ranking: 400,
      scholarships: [{ coverage: 'full', openToTurkmen: 'yes' }],
    });
    const ranked = candidate({ id: 2, ranking: 100 });
    const noNeed = rank([funded, ranked], { scholarship: 'no' });
    expect(ids(noNeed)).toEqual([2, 1]);
    expect(noNeed.ranked.find((s) => s.candidate.program.id === 1)?.reasons).not.toContain(
      'scholarship',
    );

    const partial = rank([funded, ranked], { scholarship: 'partial_ok' });
    expect(ids(partial)).toEqual([1, 2]);
    expect(partial.ranked.find((s) => s.candidate.program.id === 1)?.reasons).toContain(
      'scholarship',
    );

    // Asking for scholarship as a priority also counts even when scholarship is 'no'.
    const priority = rank([funded, ranked], { scholarship: 'no', priorities: ['scholarship'] });
    expect(ids(priority)).toEqual([1, 2]);
    expect(priority.ranked.find((s) => s.candidate.program.id === 1)?.reasons).toContain(
      'scholarship',
    );
  });

  it('english_low warns only for untested direct entry below the published minimum, without changing rank', () => {
    const ielts6 = candidate({ id: 1, requirements: { ieltsMin: 6 } });
    const toefl80 = candidate({ id: 2, requirements: { toeflMin: 80 } }); // IELTS 6.5
    const duolingo120 = candidate({ id: 3, requirements: { duolingoMin: 120 } }); // IELTS 6.5
    const noMin = candidate({ id: 4 });
    const pathway = candidate({
      id: 5,
      preYearRequired: 'yes',
      requirements: { ieltsMin: 6 },
      pathways: [{ programId: 91, level: 'foundation', years: 1, ieltsMin: null }],
    });

    const beginner = rank([ielts6, toefl80, duolingo120, noMin, pathway], {
      englishLevel: 'beginner',
    });
    const byId = (r: ReturnType<typeof rank>, id: number) =>
      r.ranked.find((s) => s.candidate.program.id === id);

    expect(byId(beginner, 1)?.warnings).toContainEqual({ code: 'english_low' });
    expect(byId(beginner, 2)?.warnings).toContainEqual({ code: 'english_low' });
    expect(byId(beginner, 3)?.warnings).toContainEqual({ code: 'english_low' });
    expect(byId(beginner, 4)?.warnings).not.toContainEqual({ code: 'english_low' });
    expect(byId(beginner, 5)?.warnings).not.toContainEqual({ code: 'english_low' });

    const fluent = rank([ielts6, toefl80, duolingo120, noMin], { englishLevel: 'fluent' });
    for (const s of fluent.ranked) {
      expect(s.warnings).not.toContainEqual({ code: 'english_low' });
    }
    // Never changes score or order.
    expect(ids(beginner)).toEqual(ids(rank([ielts6, toefl80, duolingo120, noMin, pathway])));
    expect(byId(beginner, 1)?.score).toBe(byId(fluent, 1)?.score);

    // With an English test score, no english_low warning.
    const tested = rank([ielts6], { tests: { ielts: 6 }, englishLevel: 'beginner' });
    expect(tested.ranked[0]?.warnings).not.toContainEqual({ code: 'english_low' });
  });

  it('drop counts add up', () => {
    const cs = [
      candidate({ id: 1, firstYearUsd: 20000 }),
      candidate({ id: 2, requirements: { gradeMin5: 4.9 } }),
      candidate({ id: 3, preYearRequired: 'yes' }),
      candidate({ id: 4, deadline: '2026-01-01' }),
      candidate({ id: 5, level: 'very_competitive' }),
      candidate({ id: 6 }),
    ];
    const r = rank(cs, { budgetUsd: 10000, grade5: 4.1, preYear: 'direct', start: 'this_year' });
    const dropped = Object.values(r.dropped).reduce((a, b) => a + b, 0);
    expect(dropped + r.ranked.length).toBe(cs.length);
    expect(r.dropped).toEqual({
      budget: 1,
      requirement: 1,
      pre_year: 1,
      funding: 0,
      deadline: 1,
      competitive: 1,
    });
  });

  it('on the not-sure path, the stronger suggested major ranks higher', () => {
    const law = candidate({ id: 1 });
    law.program = { ...law.program, field: 'law' };
    const arts = candidate({ id: 2 });
    arts.program = { ...arts.program, field: 'arts' };
    const r = rankPrograms([law, arts], answers({ knowsMajor: false, fields: [] }), {
      today: TODAY,
      majors: [
        { field: 'arts', points: 6, because: ['art'], tied: false },
        { field: 'law', points: 3, because: ['history'], tied: false },
      ],
    });
    expect(ids(r)).toEqual([2, 1]);
  });
});
