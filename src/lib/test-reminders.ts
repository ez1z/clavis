/**
 * Test registration reminders, sent in the same daily run as deadline
 * reminders. A student who tracks an open application that asks for a test
 * (and hasn't ticked that test's task off) hears 7 days and 1 day before
 * registration closes for a sitting they could still use: in Turkmenistan or
 * online, or abroad when the test has neither; with results due by the
 * application's deadline when both are known. One message per student,
 * sitting and mark; `test_reminder_log` makes sure it goes once.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { isLang, type Lang } from '../i18n/config.ts';
import { getTranslations } from '../i18n/index.ts';
import { isPlaceholderEmail } from './auth/telegram-plugin.ts';
import { addDays, daysBetween } from './dates.ts';
import type { Db } from './db/client.ts';
import {
  account,
  pathways,
  profiles,
  programs,
  testCentres,
  testDates,
  testReminderLog,
  trackerItems,
  trackerTasks,
  user,
  type ProgramRequirements,
} from './db/schema.ts';
import {
  TEST_REMINDER_DAYS,
  type ReminderChannel,
  type TestCode,
  type TestReminderDays,
} from './db/values.ts';
import type { Mail } from './email.ts';
import { formatDate } from './format.ts';
import { CATCH_UP_DAYS, reminderText, type ReminderDeps, type ReminderRun } from './reminders.ts';
import { localColumn } from './test-centres.ts';
import { placeGroup, requiredTests, resultsBy, taskTestCode, type PlaceGroup } from './tests.ts';
import { OPEN_STAGES, viewsByIds } from './tracker.ts';

/** The reminder due with this many days before registration closes, if any. */
export function dueTestReminder(daysLeft: number): TestReminderDays | null {
  for (const mark of TEST_REMINDER_DAYS) {
    if (daysLeft <= mark && daysLeft >= Math.max(0, mark - CATCH_UP_DAYS)) return mark;
  }
  return null;
}

export interface DueSitting {
  id: number;
  test: TestCode;
  group: PlaceGroup;
  testDate: string;
  registrationCloses: string;
  resultsBy: string | null;
  place: { en: string | null; tk: string | null; ru: string | null };
}

export interface OpenItem {
  itemId: number;
  userId: string;
  email: string;
  lang: string;
  channel: ReminderChannel;
  deadline: string | null;
  tests: TestCode[];
}

export interface DueTestReminder {
  userId: string;
  sitting: DueSitting;
  mark: TestReminderDays;
  itemIds: number[];
}

/**
 * Pairs students with sittings: the tests their open items ask for and haven't
 * ticked off, sittings they could use, results in time for a known deadline.
 */
export function matchTestReminders(
  today: string,
  sittings: readonly DueSitting[],
  items: readonly OpenItem[],
  doneTests: ReadonlySet<string>,
): DueTestReminder[] {
  // Abroad sittings only for a test with nothing in Turkmenistan or online.
  const nearby = new Set(sittings.filter((s) => s.group !== 'abroad').map((s) => s.test));
  const usable = sittings.filter((s) => s.group !== 'abroad' || !nearby.has(s.test));
  const out = new Map<string, DueTestReminder>();
  for (const sitting of usable) {
    const mark = dueTestReminder(daysBetween(today, sitting.registrationCloses));
    if (mark === null) continue;
    for (const item of items) {
      if (!item.tests.includes(sitting.test)) continue;
      if (doneTests.has(`${item.itemId}:${sitting.test}`)) continue;
      if (item.deadline && sitting.resultsBy && sitting.resultsBy > item.deadline) continue;
      if (item.deadline && item.deadline < today) continue;
      const key = `${item.userId}:${sitting.id}:${mark}`;
      const entry = out.get(key) ?? { userId: item.userId, sitting, mark, itemIds: [] };
      entry.itemIds.push(item.itemId);
      out.set(key, entry);
    }
  }
  return [...out.values()];
}

/** Sittings whose registration closes in the next week, at published centres. */
async function dueSittings(db: Db, today: string): Promise<DueSitting[]> {
  const rows = await db
    .select({
      id: testDates.id,
      testDate: testDates.testDate,
      registrationCloses: testDates.registrationCloses,
      resultsDate: testDates.resultsDate,
      test: testCentres.test,
      mode: testCentres.mode,
      countryCode: testCentres.countryCode,
      resultsDaysMax: testCentres.resultsDaysMax,
      place: testCentres.place,
      placeTk: testCentres.placeTk,
      placeRu: testCentres.placeRu,
    })
    .from(testDates)
    .innerJoin(testCentres, eq(testCentres.id, testDates.centreId))
    .where(
      and(
        sql`${testDates.registrationCloses} between ${today} and ${addDays(today, Math.max(...TEST_REMINDER_DAYS))}`,
        eq(testCentres.published, true),
      ),
    );
  return rows.flatMap((r) =>
    r.registrationCloses === null
      ? []
      : [
          {
            id: r.id,
            test: r.test,
            group: placeGroup(r),
            testDate: r.testDate,
            registrationCloses: r.registrationCloses,
            resultsBy: resultsBy(r, r.resultsDaysMax),
            place:
              r.mode === 'online'
                ? { en: null, tk: null, ru: null }
                : { en: r.place, tk: r.placeTk, ru: r.placeRu },
          },
        ],
  );
}

const pre = alias(programs, 'test_reminder_pre');

/**
 * Open program and pathway items of students who chose reminders, with the
 * tests they ask for (a pathway: its pre-year program's, as in deadline reminders).
 */
async function openItems(db: Db, tests: readonly TestCode[]): Promise<OpenItem[]> {
  const deadline = sql<
    string | null
  >`coalesce(${trackerItems.deadlineOverride}, ${programs.applicationDeadline}, ${pre.applicationDeadline})`;
  const rows = await db
    .select({
      itemId: trackerItems.id,
      userId: trackerItems.userId,
      email: user.email,
      lang: profiles.preferredLang,
      channel: profiles.reminderChannel,
      deadline,
      requirements: programs.requirements,
      preRequirements: pre.requirements,
    })
    .from(trackerItems)
    .innerJoin(user, eq(user.id, trackerItems.userId))
    .innerJoin(profiles, eq(profiles.userId, trackerItems.userId))
    .leftJoin(pathways, eq(pathways.id, trackerItems.pathwayId))
    .leftJoin(programs, eq(programs.id, trackerItems.programId))
    .leftJoin(pre, eq(pre.id, pathways.fromProgramId))
    .where(
      and(
        inArray(trackerItems.stage, [...OPEN_STAGES]),
        sql`${profiles.reminderChannel} <> 'none'`,
        sql`(${trackerItems.programId} is not null or ${trackerItems.pathwayId} is not null)`,
      ),
    );
  return rows.flatMap((r) => {
    const needed = new Set<TestCode>();
    for (const req of [r.requirements, r.preRequirements]) {
      if (req) for (const code of requiredTests(req as ProgramRequirements)) needed.add(code);
    }
    const asked = tests.filter((code) => needed.has(code));
    return asked.length === 0
      ? []
      : [
          {
            itemId: r.itemId,
            userId: r.userId,
            email: r.email,
            lang: r.lang,
            channel: r.channel,
            deadline: r.deadline,
            tests: asked,
          },
        ];
  });
}

/** `item:test` for every test task a student has ticked off. */
async function doneTestTasks(db: Db, itemIds: number[]): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const rows = await db
    .select({ itemId: trackerTasks.itemId, code: trackerTasks.code })
    .from(trackerTasks)
    .where(and(inArray(trackerTasks.itemId, itemIds), eq(trackerTasks.done, true)));
  const done = new Set<string>();
  for (const row of rows) {
    const test = taskTestCode(row.code);
    if (test) done.add(`${row.itemId}:${test}`);
  }
  return done;
}

export function testReminderMail(
  lang: Lang,
  to: string,
  sitting: DueSitting,
  names: string[],
  today: string,
  links: { test: string; profile: string },
): Mail {
  const t = getTranslations(lang);
  const test = t(`test.name.${sitting.test}`);
  const place =
    localColumn(lang, sitting.place.en, sitting.place.tk, sitting.place.ru)?.text ??
    t('tests.group.online');
  const date = formatDate(lang, sitting.registrationCloses);
  return {
    kind: 'reminder',
    to,
    subject: t('email.testReminder.subject', { test, date }),
    text: [
      t('email.testReminder.body', {
        test,
        testDate: formatDate(lang, sitting.testDate),
        place,
        date,
        n: daysBetween(today, sitting.registrationCloses),
      }),
      '',
      t('email.testReminder.forItems', { names: names.join(', ') }),
      t('email.testReminder.open', { url: links.test }),
      '',
      t('email.testReminder.why'),
      t('email.reminder.stop', { url: links.profile }),
      '',
      'Clavis',
    ].join('\n'),
  };
}

export async function runTestReminders(deps: ReminderDeps): Promise<ReminderRun> {
  const { db, mailer, siteUrl, today } = deps;
  const now = deps.now ?? new Date();
  const run: ReminderRun = { sent: 0, failed: 0, skipped: 0 };

  const sittings = await dueSittings(db, today);
  if (sittings.length === 0) return run;
  const items = await openItems(db, [...new Set(sittings.map((s) => s.test))]);
  if (items.length === 0) return run;
  const done = await doneTestTasks(
    db,
    items.map((i) => i.itemId),
  );
  const due = matchTestReminders(today, sittings, items, done);
  if (due.length === 0) return run;

  const owner = new Map(items.map((i) => [i.userId, i]));
  const telegramUsers = [
    ...new Set(due.filter((d) => owner.get(d.userId)?.channel === 'telegram').map((d) => d.userId)),
  ];
  const telegramIds = new Map<string, string>();
  if (telegramUsers.length > 0) {
    const rows = await db
      .select({ userId: account.userId, accountId: account.accountId })
      .from(account)
      .where(and(eq(account.providerId, 'telegram'), inArray(account.userId, telegramUsers)));
    for (const row of rows) telegramIds.set(row.userId, row.accountId);
  }

  // Item names in each student's language.
  const langOf = (userId: string): Lang => {
    const l = owner.get(userId)?.lang ?? 'tk';
    return isLang(l) ? l : 'tk';
  };
  const byLang = new Map<Lang, number[]>();
  for (const d of due) {
    const lang = langOf(d.userId);
    byLang.set(lang, [...(byLang.get(lang) ?? []), ...d.itemIds]);
  }
  const names = new Map<number, string>();
  for (const [lang, ids] of byLang) {
    for (const view of await viewsByIds(db, lang, [...new Set(ids)])) {
      names.set(view.id, view.name.text);
    }
  }

  for (const d of due) {
    const student = owner.get(d.userId);
    const lang = langOf(d.userId);
    const telegramId = telegramIds.get(d.userId);
    const canSend =
      student !== undefined &&
      (student.channel === 'email'
        ? mailer !== null && !isPlaceholderEmail(student.email)
        : student.channel === 'telegram' && telegramId !== undefined && Boolean(deps.telegram));
    if (!student || !canSend) {
      run.skipped++;
      continue;
    }

    const claimed = await db
      .insert(testReminderLog)
      .values({ userId: d.userId, testDateId: d.sitting.id, daysBefore: d.mark, sentAt: now })
      .onConflictDoNothing()
      .returning({ id: testReminderLog.testDateId });
    if (claimed.length === 0) {
      run.skipped++;
      continue;
    }

    const mail = testReminderMail(
      lang,
      student.email,
      d.sitting,
      [...new Set(d.itemIds.map((id) => names.get(id)).filter((n): n is string => Boolean(n)))],
      today,
      {
        test: `${siteUrl}/${lang}/tests/${d.sitting.test}`,
        profile: `${siteUrl}/${lang}/my/profile`,
      },
    );
    try {
      if (student.channel === 'email') await mailer?.send(mail);
      else await deps.telegram?.(telegramId ?? '', reminderText(mail));
      run.sent++;
    } catch (error) {
      await db
        .delete(testReminderLog)
        .where(
          and(
            eq(testReminderLog.userId, d.userId),
            eq(testReminderLog.testDateId, d.sitting.id),
            eq(testReminderLog.daysBefore, d.mark),
          ),
        );
      console.error(`[clavis test reminders] date ${d.sitting.id}: ${String(error)}`);
      run.failed++;
    }
  }
  return run;
}
