/**
 * Where to take each test: matching a program's tests, typed sittings, the
 * admin save, the test pages' reads and registration reminders. Seed facts
 * used (scripts/seed-data.ts, today = TODAY): program 101 asks for IELTS 6 and
 * closes in 60 days.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ensureProfile, updateProfile } from '../../src/lib/account.ts';
import { parseTestCentre } from '../../src/lib/admin/test-centres.ts';
import { addDays } from '../../src/lib/dates.ts';
import {
  testDates,
  testReminderLog,
  trackerItems,
  trackerTasks,
  user,
} from '../../src/lib/db/schema.ts';
import type { Mail, Mailer } from '../../src/lib/email.ts';
import { getTestCentres, getTestPlaces } from '../../src/lib/test-centres.ts';
import {
  dueTestReminder,
  matchTestReminders,
  runTestReminders,
  type DueSitting,
  type OpenItem,
} from '../../src/lib/test-reminders.ts';
import {
  otherTestCode,
  parseSittings,
  requiredTests,
  resultsBy,
  sittingsText,
  taskTestCode,
} from '../../src/lib/tests.ts';
import { trackTarget } from '../../src/lib/tracker.ts';
import { createTestDb, TODAY, type TestDb } from './db/test-db.ts';

describe('which tests a program asks for', () => {
  it('maps other-test names to the tests we have pages for', () => {
    expect(
      [
        'TR-YÖS',
        'YÖS',
        'SAT',
        'PTE Academic',
        'PTE',
        'MUET',
        'TOEFL iBT (to skip English prep)',
        'TOEFL Essentials',
        'IELTS (to skip English prep)',
        'Russian language',
        'ТРКИ-1',
        'Duolingo English Test',
        'Cambridge C1 Advanced',
        'Satellite design portfolio',
      ].map(otherTestCode),
    ).toEqual([
      'yos',
      'yos',
      'sat',
      'pte',
      'pte',
      'muet',
      'toefl',
      null,
      'ielts',
      'trki',
      'trki',
      'duolingo',
      null,
      null,
    ]);
  });

  it('lists each test once, in page order, leaving the school grade out', () => {
    expect(
      requiredTests({
        ieltsMin: 6,
        toeflMin: null,
        duolingoMin: null,
        satMin: 1100,
        gradeMin: '4/5',
        otherTests: [
          { name: 'TR-YÖS', min: '45' },
          { name: 'IELTS (to skip English prep)', min: '6.5' },
        ],
        documents: [],
      } as never),
    ).toEqual(['ielts', 'sat', 'yos']);
  });

  it('reads the test of a pre-filled tracker task', () => {
    expect(
      ['ielts:6.5', 'test:SAT:1200', 'test:TR-YÖS:50', 'doc:passport', null].map(taskTestCode),
    ).toEqual(['ielts', 'sat', 'yos', null, null]);
  });
});

describe('sittings typed one a line', () => {
  it('reads dates with optional closing and results dates, sorted', () => {
    const { sittings, badLine } = parseSittings(
      '2027-05-01 | 2027-04-16 | 2027-05-14\n\n2027-03-06 | - | 2027-03-19\n2027-04-11',
    );
    expect(badLine).toBeNull();
    expect(sittings).toEqual([
      { testDate: '2027-03-06', registrationCloses: null, resultsDate: '2027-03-19' },
      { testDate: '2027-04-11', registrationCloses: null, resultsDate: null },
      { testDate: '2027-05-01', registrationCloses: '2027-04-16', resultsDate: '2027-05-14' },
    ]);
    expect(sittingsText(sittings)).toBe(
      '2027-03-06 | - | 2027-03-19\n2027-04-11\n2027-05-01 | 2027-04-16 | 2027-05-14',
    );
  });

  it.each([
    ['2027-02-30', 1],
    ['2027-03-06 | 2027-03-07', 1],
    ['2027-03-06 | - | 2027-03-01', 1],
    ['2027-03-06\n2027-03-06', 2],
    ['2027-03-06 | - | - | extra', 1],
    ['next spring', 1],
  ])('points at the bad line in %j', (value, line) => {
    expect(parseSittings(value)).toEqual({ sittings: [], badLine: line });
  });

  it('works out when results are due', () => {
    expect(resultsBy({ testDate: '2027-03-06', resultsDate: '2027-03-19' }, 3)).toBe('2027-03-19');
    expect(resultsBy({ testDate: '2027-03-06', resultsDate: null }, 5)).toBe('2027-03-11');
    expect(resultsBy({ testDate: '2027-03-06', resultsDate: null }, null)).toBeNull();
  });
});

describe('registration reminder matching', () => {
  it('is due 7 to 5 days before and on the last two days', () => {
    expect([8, 7, 6, 5, 4, 2, 1, 0, -1].map(dueTestReminder)).toEqual([
      null,
      7,
      7,
      7,
      null,
      null,
      1,
      1,
      null,
    ]);
  });

  const sitting = (over: Partial<DueSitting>): DueSitting => ({
    id: 1,
    test: 'sat',
    group: 'turkmenistan',
    testDate: addDays(TODAY, 20),
    registrationCloses: addDays(TODAY, 7),
    resultsBy: addDays(TODAY, 33),
    place: { en: 'Ashgabat, Turkmenistan', tk: null, ru: null },
    ...over,
  });
  const item = (over: Partial<OpenItem>): OpenItem => ({
    itemId: 10,
    userId: 'u',
    email: 'u@mail.test',
    lang: 'en',
    channel: 'email',
    deadline: addDays(TODAY, 60),
    tests: ['sat'],
    ...over,
  });

  it("groups a student's items under one reminder per sitting", () => {
    const due = matchTestReminders(
      TODAY,
      [sitting({})],
      [item({}), item({ itemId: 11 }), item({ itemId: 12, userId: 'other' })],
      new Set(),
    );
    expect(due.map((d) => [d.userId, d.mark, d.itemIds])).toEqual([
      ['u', 7, [10, 11]],
      ['other', 7, [12]],
    ]);
  });

  it('skips a ticked-off test, results after the deadline and a passed deadline', () => {
    expect(matchTestReminders(TODAY, [sitting({})], [item({})], new Set(['10:sat']))).toEqual([]);
    expect(
      matchTestReminders(TODAY, [sitting({})], [item({ deadline: addDays(TODAY, 30) })], new Set()),
    ).toEqual([]);
    expect(
      matchTestReminders(TODAY, [sitting({})], [item({ deadline: addDays(TODAY, -1) })], new Set()),
    ).toEqual([]);
    // Unknown results or deadline: still worth knowing.
    expect(
      matchTestReminders(
        TODAY,
        [sitting({ resultsBy: null })],
        [item({ deadline: addDays(TODAY, 30) })],
        new Set(),
      ),
    ).toHaveLength(1);
    expect(
      matchTestReminders(TODAY, [sitting({})], [item({ deadline: null })], new Set()),
    ).toHaveLength(1);
  });

  it('only reminds of sittings abroad for a test with nothing nearer', () => {
    const abroad = sitting({ id: 2, group: 'abroad' });
    expect(
      matchTestReminders(TODAY, [sitting({}), abroad], [item({})], new Set()).map(
        (d) => d.sitting.id,
      ),
    ).toEqual([1]);
    expect(
      matchTestReminders(TODAY, [abroad], [item({})], new Set()).map((d) => d.sitting.id),
    ).toEqual([2]);
  });
});

describe('with a database', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
    await t.db
      .insert(user)
      .values({ id: 'admin', name: '', email: 'admin@mail.test', emailVerified: true });
  }, 60_000);
  afterAll(async () => {
    await t.dispose();
  });

  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [k, v] of Object.entries(fields)) data.set(k, v);
    return data;
  };
  const centre = (fields: Record<string, string>) =>
    form({
      test: 'ielts',
      mode: 'in_person',
      name: 'Demo centre',
      place_en: 'Ashgabat, Turkmenistan',
      country_code: 'TM',
      fee_amount: '200',
      fee_currency: 'usd',
      results_days_min: '3',
      source_url: 'https://example.org/centre',
      last_checked: TODAY,
      last_checked_was: TODAY,
      published: 'on',
      ...fields,
    });

  async function save(fields: Record<string, string>, id: number | null = null) {
    const parsed = parseTestCentre(centre(fields), TODAY);
    expect(parsed.errors).toEqual({});
    const result = await parsed.save(t.db, 'admin', id, null);
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    return result.id;
  }

  it('checks a centre before saving', () => {
    const parsed = parseTestCentre(
      centre({
        test: 'gre',
        place_en: '',
        country_code: 'TKM',
        fee_currency: '',
        results_days_min: '5',
        results_days_max: '2',
        dates: '2027-01-10\n2027-01-40',
        source_url: '',
      }),
      TODAY,
    );
    expect(Object.keys(parsed.errors).sort()).toEqual([
      'country_code',
      'dates',
      'fee_currency',
      'place',
      'results_days_max',
      'source_url',
      'test',
    ]);
    expect(parsed.errors['dates']?.params).toEqual({ line: '2' });
  });

  it('keeps the ids of dates that stay when a centre is saved again', async () => {
    const id = await save({
      dates: `${addDays(TODAY, 10)} | ${addDays(TODAY, 3)}\n${addDays(TODAY, 40)}`,
    });
    const before = await t.db.select().from(testDates).where(eq(testDates.centreId, id));
    const kept = before.find((d) => d.testDate === addDays(TODAY, 40));
    await save(
      { dates: `${addDays(TODAY, 40)} | ${addDays(TODAY, 30)}\n${addDays(TODAY, 70)}` },
      id,
    );
    const after = await t.db.select().from(testDates).where(eq(testDates.centreId, id));
    expect(after.map((d) => d.testDate).sort()).toEqual([addDays(TODAY, 40), addDays(TODAY, 70)]);
    expect(after.find((d) => d.testDate === addDays(TODAY, 40))).toMatchObject({
      id: kept?.id,
      registrationCloses: addDays(TODAY, 30),
    });
  });

  it('shows published centres in Turkmenistan first, with coming dates only', async () => {
    await save({
      test: 'pte',
      mode: 'in_person',
      name: 'Abroad centre',
      place_en: 'Tashkent, Uzbekistan',
      country_code: 'UZ',
      dates: `${addDays(TODAY, -5)}\n${addDays(TODAY, 15)}`,
    });
    await save({
      test: 'pte',
      name: 'Ashgabat centre',
      results_days_min: '',
      results_days_max: '2',
    });
    await save({ test: 'pte', name: 'Draft centre', published: '' });
    const centres = await getTestCentres(t.db, 'tk', 'pte', TODAY);
    expect(centres.map((c) => [c.name, c.group])).toEqual([
      ['Ashgabat centre', 'turkmenistan'],
      ['Abroad centre', 'abroad'],
    ]);
    expect(centres[0]).toMatchObject({
      fee: { amount: 200, currency: 'USD', from: false },
      results: { min: null, max: 2 },
      place: { text: 'Ashgabat, Turkmenistan', fallback: true },
    });
    expect(centres[1]?.sittings.map((s) => s.testDate)).toEqual([addDays(TODAY, 15)]);
    expect(await getTestPlaces(t.db, ['pte', 'muet'])).toEqual({ pte: 'turkmenistan' });
  });

  describe('registration reminders', () => {
    const mails: Mail[] = [];
    const mailer: Mailer = {
      async send(mail) {
        mails.push(mail);
      },
    };
    const run = (today: string) =>
      runTestReminders({ db: t.db, mailer, siteUrl: 'https://clavis.test', today });

    beforeEach(() => {
      mails.length = 0;
    });

    it('reminds a student tracking a program that asks for the test, once per mark', async () => {
      const closes = addDays(TODAY, 7);
      await save({
        test: 'ielts',
        name: 'IELTS Ashgabat',
        dates: `${addDays(TODAY, 21)} | ${closes}`,
      });

      await t.db
        .insert(user)
        .values({ id: 'tester', name: '', email: 'tester@mail.test', emailVerified: true });
      await ensureProfile(t.db, 'tester', 'en');
      await updateProfile(t.db, 'tester', { reminderChannel: 'email' });
      const tracked = await trackTarget(t.db, 'tester', { type: 'program', id: 101 });
      expect(tracked.ok).toBe(true);

      expect((await run(TODAY)).sent).toBe(1);
      expect(mails[0]?.to).toBe('tester@mail.test');
      expect(mails[0]?.subject).toContain('IELTS');
      expect(mails[0]?.text).toContain('https://clavis.test/en/tests/ielts');
      expect((await run(TODAY)).sent).toBe(0);
      // Not due between the marks.
      expect((await run(addDays(TODAY, 3))).sent).toBe(0);
      expect((await run(addDays(TODAY, 6))).sent).toBe(1);
      expect(await t.db.select().from(testReminderLog)).toHaveLength(2);
    });

    it('stays quiet once the test task is ticked off', async () => {
      await t.db.delete(testReminderLog);
      const [item] = await t.db
        .select()
        .from(trackerItems)
        .where(eq(trackerItems.userId, 'tester'));
      await t.db
        .update(trackerTasks)
        .set({ done: true })
        .where(eq(trackerTasks.itemId, item?.id ?? 0));
      expect((await run(TODAY)).sent).toBe(0);
    });
  });
});
