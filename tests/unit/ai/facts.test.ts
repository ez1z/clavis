/* eslint-disable @typescript-eslint/no-non-null-assertion -- tests read rows they just wrote */
/** Facts against the demo seed: record 101 is a bachelor's with IELTS 6; see tests/unit/tracker.test.ts. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  factsJson,
  matchReviewFacts,
  recordFitFacts,
  recordSummaryFacts,
  trackerNextFacts,
} from '../../../src/lib/ai/facts.ts';
import { ensureProfile } from '../../../src/lib/account.ts';
import { getUniversityPage } from '../../../src/lib/db/catalog.ts';
import { getProgramPageById } from '../../../src/lib/db/queries.ts';
import { user } from '../../../src/lib/db/schema.ts';
import type { MatchAnswers } from '../../../src/lib/match/answers.ts';
import { coarseFilters, loadCandidates } from '../../../src/lib/match/candidates.ts';
import { findMatchResults } from '../../../src/lib/match/results.ts';
import {
  addTask,
  getTrackerItem,
  setNotes,
  setTaskDone,
  trackTarget,
} from '../../../src/lib/tracker.ts';
import { createTestDb, TODAY, type TestDb } from '../db/test-db.ts';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
}, 60_000);
afterAll(async () => t?.dispose());

const answers = (o: Partial<MatchAnswers> = {}): MatchAnswers => ({
  version: 2,
  role: 'student',
  start: 'next_year',
  knowsMajor: true,
  fields: [],
  subjects: [],
  work: [],
  countries: 'any',
  place: 'any',
  languages: ['any'],
  tests: { ielts: 6.5 },
  englishLevel: null,
  grade5: 4.5,
  preYear: 'yes',
  budgetUsd: null,
  scholarship: 'no',
  priorities: [],
  ...o,
});
const opts = { lang: 'en' as const, today: TODAY };

describe('match_review facts', () => {
  it('holds the answers and the five best programs, with our own chance, reasons and totals', async () => {
    const a = answers();
    const results = await findMatchResults(t.db, a, { ...opts, pageSize: 100 });
    const facts = matchReviewFacts({
      lang: 'en',
      dataVersion: 3,
      answers: a,
      ranked: results.programs,
    });
    expect(facts).toMatchObject({ kind: 'match_review', lang: 'en', data_version: 3 });
    const top = facts['top'] as Record<string, unknown>[];
    expect(top).toHaveLength(5);
    expect(facts['matches_total']).toBe(results.programs.length);
    expect(top[0]).toMatchObject({
      program: results.programs[0]!.candidate.program.name.text,
      chance: results.programs[0]!.chance,
      reasons: results.programs[0]!.reasons,
      total_years: results.programs[0]!.path.totalYears,
    });
    expect(facts['answers']).toMatchObject({
      grade_5: 4.5,
      tests: { ielts: 6.5, sat: null },
      would_enjoy: [],
      would_not_enjoy: [],
    });
    expect(facts['answers']).not.toHaveProperty('activities');
    const withActivities = matchReviewFacts({
      lang: 'en',
      dataVersion: 3,
      answers: answers({
        activities: { ledger: 'yes', sell: 'yes', program: 'maybe', house: 'no' },
      }),
      ranked: results.programs,
    });
    // English activity texts in ACTIVITIES order; "maybe" is omitted.
    expect(withActivities['answers']).toMatchObject({
      would_enjoy: ['Plan how to sell a new product', 'Keep track of what a shop earns and spends'],
      would_not_enjoy: ['Draw the plan of a house'],
    });
  });

  it('writes unknowns as null, never as a guess', async () => {
    const results = await findMatchResults(t.db, answers(), { ...opts, pageSize: 100 });
    const top = matchReviewFacts({
      lang: 'en',
      dataVersion: 1,
      answers: answers(),
      ranked: results.programs,
    })['top'] as Record<string, unknown>[];
    for (const p of top) {
      expect(p).toHaveProperty('tuition_per_year_usd');
      expect(p).toHaveProperty('first_year_cost_confirmed_part_usd');
      expect(
        p['tuition_per_year_usd'] === null || typeof p['tuition_per_year_usd'] === 'number',
      ).toBe(true);
    }
  });

  it('is the same text for the same input', async () => {
    const results = await findMatchResults(t.db, answers(), { ...opts, pageSize: 100 });
    const make = () =>
      factsJson(
        matchReviewFacts({
          lang: 'en',
          dataVersion: 1,
          answers: answers(),
          ranked: results.programs,
        }),
      );
    expect(make()).toBe(make());
  });
});

describe('record_fit facts', () => {
  it('runs the record through rankPrograms with the answers', async () => {
    const a = answers();
    const candidates = (await loadCandidates(t.db, coarseFilters(a, []), opts)).filter(
      (c) => c.program.id === 101,
    );
    expect(candidates).toHaveLength(1);
    const subject = { type: 'program' as const, name: candidates[0]!.program.name.text };
    const facts = recordFitFacts({
      lang: 'en',
      today: TODAY,
      dataVersion: 2,
      answers: a,
      candidates,
      majors: [],
      subject,
    });
    expect(facts['fit']).toHaveLength(1);
    expect(facts['not_matching']).toEqual({});
    expect(facts['subject']).toEqual(subject);

    const strict = recordFitFacts({
      lang: 'en',
      today: TODAY,
      dataVersion: 2,
      answers: answers({ budgetUsd: 1 }),
      candidates,
      majors: [],
      subject,
    });
    expect(strict['fit']).toEqual([]);
    expect(Object.keys(strict['not_matching'] as object).length).toBeGreaterThan(0);
  });
});

describe('record_summary facts', () => {
  it('summarizes a program with totals, requirements and unknowns', async () => {
    const page = (await getProgramPageById(t.db, 101, opts))!;
    const facts = recordSummaryFacts({
      type: 'program',
      lang: 'en',
      dataVersion: 4,
      page,
      city: null,
    });
    expect(facts).toMatchObject({
      kind: 'record_summary',
      type: 'program',
      data_version: 4,
      program: page.program.name.text,
      duration_years: page.program.durationYears,
      tuition_per_year_usd: page.program.tuitionPerYearUsd,
      requirements: { ielts_min: 6 },
      city_facts: { size: null, safety: null },
    });
    expect((facts['paths'] as { total_years: number }[])[0]!.total_years).toBe(
      page.paths[0]!.totalYears,
    );
  });

  it('gives the local-currency tuition only when the university quotes another currency', async () => {
    const page = (await getProgramPageById(t.db, 101, opts))!;
    const withCurrency = (amount: number | null, currency: string) =>
      recordSummaryFacts({
        type: 'program',
        lang: 'en',
        dataVersion: 4,
        page: {
          ...page,
          program: { ...page.program, tuitionAmount: amount, tuitionCurrency: currency },
        },
        city: null,
      });
    expect(withCurrency(null, 'USD')).not.toHaveProperty('tuition_in_local_currency');
    expect(withCurrency(8778, 'USD')).not.toHaveProperty('tuition_in_local_currency');
    expect(withCurrency(36000, 'MYR')).toMatchObject({
      tuition_in_local_currency: { amount: 36000, currency: 'MYR' },
    });
  });

  it('summarizes a university with its programs', async () => {
    const page = (await getUniversityPage(t.db, 'demo-university-1', opts))!;
    const facts = recordSummaryFacts({ type: 'university', lang: 'en', dataVersion: 4, page });
    expect(facts).toMatchObject({
      type: 'university',
      university: page.university.name.text,
      bachelors_count: page.bachelors.length,
      ministry_status: page.university.ministryStatus,
    });
    expect((facts['bachelors'] as unknown[]).length).toBeLessThanOrEqual(8);
  });
});

describe('tracker_next facts', () => {
  it('has the stage, deadline, days left (ours) and task labels, and nothing the student typed', async () => {
    const id = 'ai-facts-user';
    await t.db
      .insert(user)
      .values({ id, name: 'Aman Secret', email: 'aman.secret@mail.test', emailVerified: true });
    await ensureProfile(t.db, id, 'en');
    const tracked = await trackTarget(t.db, id, { type: 'program', id: 101 });
    if (!tracked.ok) throw new Error('track failed');
    await setNotes(t.db, id, tracked.id, 'my private note about visas');
    await addTask(t.db, id, tracked.id, 'call my uncle Berdi');
    const found = (await getTrackerItem(t.db, id, tracked.id, 'en'))!;
    await setTaskDone(t.db, id, tracked.id, found.tasks[0]!.id, true);
    const again = (await getTrackerItem(t.db, id, tracked.id, 'en'))!;

    const facts = trackerNextFacts({
      lang: 'en',
      today: TODAY,
      item: again.item,
      tasks: again.tasks,
    });
    expect(facts).toMatchObject({
      kind: 'tracker_next',
      today: TODAY,
      stage: 'planning',
      deadline: again.item.deadline,
      days_left: 60,
    });
    expect((facts['open_tasks'] as string[]).length).toBeGreaterThan(0);
    expect((facts['done_tasks'] as string[]).length).toBe(1);
    const text = factsJson(facts);
    for (const secret of ['visas', 'Berdi', 'Aman', 'aman.secret', id])
      expect(text).not.toContain(secret);
  });
});

describe('privacy', () => {
  it('never carries identity keys', async () => {
    const results = await findMatchResults(t.db, answers(), { ...opts, pageSize: 100 });
    const text = factsJson(
      matchReviewFacts({
        lang: 'en',
        dataVersion: 1,
        answers: answers(),
        ranked: results.programs,
      }),
    );
    expect(text).not.toMatch(/email|telegram|user_?id|"name":/i);
  });
});
