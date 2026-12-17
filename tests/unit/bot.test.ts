/**
 * @myclavisbot: deep links, commands, buttons, inline search, reminder
 * buttons and snoozes, and the opt-in alerts, against the real migrated D1
 * (demo seed). Telegram itself is a recording fake.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ensureProfile, updateProfile } from '../../src/lib/account.ts';
import {
  changeLine,
  changesOf,
  excerpt,
  notifyAdmins,
  notifyHelped,
  notifyReply,
  runWatchDigest,
  WATCH_SINCE_KEY,
} from '../../src/lib/bot/alerts.ts';
import { doneData, snoozeData } from '../../src/lib/bot/callback-data.ts';
import { appUrl, type BotDeps } from '../../src/lib/bot/context.ts';
import { handleUpdate, SNOOZE_DAYS } from '../../src/lib/bot/handlers.ts';
import { telegramAdmins } from '../../src/lib/bot/inbox.ts';
import { inlineResults } from '../../src/lib/bot/inline.ts';
import { sameSecret } from '../../src/lib/bot/secret.ts';
import { COMMANDS, LIMITS, setupCalls } from '../../src/lib/bot/setup.ts';
import {
  decodeStartParam,
  encodeStartParam,
  miniAppLink,
  startPath,
} from '../../src/lib/bot/start-param.ts';
import { parseCommand, updateSchema, type Update } from '../../src/lib/bot/updates.ts';
import { addDays } from '../../src/lib/dates.ts';
import {
  account,
  auditLog,
  profiles,
  reminderSnoozes,
  replies,
  savedItems,
  settings,
  threads,
  trackerItems,
  user,
} from '../../src/lib/db/schema.ts';
import { getTranslations } from '../../src/i18n/index.ts';
import { runReminders } from '../../src/lib/reminders.ts';
import type { SendOptions, TelegramSender } from '../../src/lib/telegram-bot.ts';
import { setDeadline, trackTarget } from '../../src/lib/tracker.ts';
import { createTestDb, TODAY, type TestDb } from './db/test-db.ts';

const SITE = 'https://clavis.test';
let t: TestDb;
let n = 0;
let tgId = 500_000_000;

interface Call {
  method: string;
  params: Record<string, unknown>;
}
const calls: Call[] = [];

function deps(): BotDeps {
  return {
    db: t.db,
    api: async (method, params) => {
      calls.push({ method, params });
      return true;
    },
    kv: t.kv,
    siteUrl: SITE,
    botUsername: 'myclavisbot',
    today: TODAY,
  };
}

interface Sent {
  to: string;
  text: string;
  options?: SendOptions;
}
const sent: Sent[] = [];
const sender: TelegramSender = async (to, text, options) => {
  sent.push({ to, text, ...(options ? { options } : {}) });
};

async function newUser({ telegram = true, lang = 'en' as 'en' | 'ru' | 'tk' } = {}) {
  const id = `bot-user-${++n}`;
  const telegramId = String(++tgId);
  await t.db
    .insert(user)
    .values({ id, name: '', email: `${id}@telegram.test`, emailVerified: true });
  await ensureProfile(t.db, id, lang);
  if (telegram) {
    await t.db.insert(account).values({
      id: `acc-${id}`,
      accountId: telegramId,
      providerId: 'telegram',
      userId: id,
      updatedAt: new Date(),
    });
  }
  return { id, telegramId: Number(telegramId) };
}

const message = (from: number, text: string, chatType = 'private'): Update => ({
  update_id: 1,
  message: { message_id: 1, from: { id: from }, chat: { id: from, type: chatType }, text },
});
const tap = (from: number, data: string): Update => ({
  update_id: 2,
  callback_query: {
    id: 'cb',
    from: { id: from },
    data,
    message: { message_id: 9, chat: { id: from } },
  },
});
const lastSend = () => calls.filter((c) => c.method === 'sendMessage').at(-1)?.params;
const buttonsOf = (params: Record<string, unknown> | undefined) =>
  (
    (params?.['reply_markup'] as { inline_keyboard?: Record<string, unknown>[][] } | undefined)
      ?.inline_keyboard ?? []
  ).flat();

async function track(userId: string, type: 'program' | 'scholarship', id: number) {
  const result = await trackTarget(t.db, userId, { type, id });
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

beforeAll(async () => {
  t = await createTestDb();
}, 60_000);
afterAll(async () => {
  await t.dispose();
});
beforeEach(() => {
  calls.length = 0;
  sent.length = 0;
});

describe('deep links', () => {
  it('encodes and decodes records and pages, and refuses anything else', () => {
    for (const target of [
      { kind: 'university', id: 12 },
      { kind: 'program', id: 101 },
      { kind: 'scholarship', id: 3 },
      { kind: 'thread', id: 88 },
      { kind: 'tracker-item', id: 7 },
      { kind: 'page', page: 'match' },
    ] as const) {
      expect(decodeStartParam(encodeStartParam(target))).toEqual(target);
    }
    for (const bad of [
      '',
      'x-1',
      'u-0',
      'u-01',
      'u-99999999999',
      'u-1;drop',
      'a'.repeat(65),
      null,
    ]) {
      expect(decodeStartParam(bad)).toBeNull();
    }
    expect(miniAppLink('myclavisbot', { kind: 'university', id: 1 })).toBe(
      'https://t.me/myclavisbot?startapp=u-1',
    );
  });

  it('leads to published pages only', async () => {
    expect(await startPath(t.db, 'ru', { kind: 'university', id: 1 })).toBe(
      '/ru/universities/demo-university-1',
    );
    // Demo University 9 is unpublished.
    expect(await startPath(t.db, 'ru', { kind: 'university', id: 9 })).toBeNull();
    expect(await startPath(t.db, 'tk', { kind: 'page', page: 'tracker' })).toBe('/tk/my/tracker');
  });
});

describe('updates and commands', () => {
  it('parses commands, with or without the bot mention', () => {
    expect(parseCommand('/start u-12', 'myclavisbot')).toEqual({ command: 'start', arg: 'u-12' });
    expect(parseCommand('/help@MyClavisBot', 'myclavisbot')).toEqual({ command: 'help', arg: '' });
    expect(parseCommand('/help@otherbot', 'myclavisbot')).toBeNull();
    expect(parseCommand('hello', 'myclavisbot')).toBeNull();
  });

  it('drops unknown fields and refuses bad updates', () => {
    expect(updateSchema.safeParse({ update_id: 1, poll: {} }).success).toBe(true);
    expect(updateSchema.safeParse({ update_id: 'x' }).success).toBe(false);
  });

  it('compares the webhook secret exactly', () => {
    expect(sameSecret('abc', 'abc')).toBe(true);
    expect(sameSecret('abd', 'abc')).toBe(false);
    expect(sameSecret('abcd', 'abc')).toBe(false);
    expect(sameSecret(null, 'abc')).toBe(false);
    expect(sameSecret('', '')).toBe(false);
  });

  it('/start welcomes in Telegram language and opens the Mini App', async () => {
    await handleUpdate(deps(), {
      update_id: 1,
      message: {
        message_id: 1,
        from: { id: 41, language_code: 'ru' },
        chat: { id: 41, type: 'private' },
        text: '/start',
      },
    });
    const params = lastSend();
    expect(params?.['text']).toContain(getTranslations('ru')('bot.start.welcome'));
    expect(buttonsOf(params)[0]).toMatchObject({ web_app: { url: appUrl(SITE, '/ru') } });
  });

  it('/start with a deep link opens that page; a gone record says so', async () => {
    await handleUpdate(deps(), message(42, '/start u-1'));
    expect(buttonsOf(lastSend())[0]).toMatchObject({
      web_app: { url: appUrl(SITE, '/tk/universities/demo-university-1') },
    });
    await handleUpdate(deps(), message(42, '/start u-9'));
    expect(lastSend()?.['text']).toBe(getTranslations('tk')('bot.start.notFound'));
  });

  it('stays quiet in groups and answers anything else with Open Clavis', async () => {
    await handleUpdate(deps(), message(43, '/start', 'group'));
    expect(calls).toHaveLength(0);
    await handleUpdate(deps(), message(43, 'what about Malaysia?'));
    expect(lastSend()?.['text']).toBe(getTranslations('tk')('bot.unknown'));
  });

  it('/deadlines asks to open Clavis first, then lists open applications', async () => {
    await handleUpdate(deps(), message(44, '/deadlines'));
    expect(lastSend()?.['text']).toBe(getTranslations('tk')('bot.notLinked'));

    const me = await newUser();
    const item = await track(me.id, 'program', 101);
    await setDeadline(t.db, me.id, item, addDays(TODAY, 7));
    await handleUpdate(deps(), message(me.telegramId, '/deadlines'));
    const text = String(lastSend()?.['text']);
    expect(text).toContain('Your next deadlines:');
    expect(text).toContain('7 days left');
  });

  it('/language remembers the choice, with or without an account', async () => {
    await handleUpdate(deps(), tap(45, 'lang:en'));
    expect(calls.find((c) => c.method === 'editMessageText')?.params['text']).toBe(
      "Done. I'll write in English.",
    );
    await handleUpdate(deps(), message(45, '/privacy'));
    expect(lastSend()?.['text']).toBe(getTranslations('en')('bot.privacy.body'));

    const me = await newUser({ lang: 'en' });
    await handleUpdate(deps(), tap(me.telegramId, 'lang:ru'));
    const row = await t.db.select().from(profiles).where(eq(profiles.userId, me.id)).get();
    expect(row?.preferredLang).toBe('ru');
  });

  it('/settings switches alerts on and off', async () => {
    const me = await newUser();
    await handleUpdate(deps(), message(me.telegramId, '/settings'));
    expect(buttonsOf(lastSend()).map((b) => String(b['text']).slice(0, 1))).toEqual([
      '⬜',
      '⬜',
      '⬜',
    ]);

    await handleUpdate(deps(), tap(me.telegramId, 'set:rep'));
    await handleUpdate(deps(), tap(me.telegramId, 'set:rem'));
    const row = await t.db.select().from(profiles).where(eq(profiles.userId, me.id)).get();
    expect(row).toMatchObject({
      notifyReplies: true,
      notifyChanges: false,
      reminderChannel: 'telegram',
    });
    expect(calls.filter((c) => c.method === 'answerCallbackQuery')).toHaveLength(2);
  });
});

describe('reminder buttons', () => {
  it('Submitted ✓ moves only my own open item, and drops the buttons', async () => {
    const me = await newUser();
    const other = await newUser();
    const item = await track(me.id, 'program', 101);

    await handleUpdate(deps(), tap(other.telegramId, doneData(item)));
    let row = await t.db.select().from(trackerItems).where(eq(trackerItems.id, item)).get();
    expect(row?.stage).toBe('planning');

    await handleUpdate(deps(), tap(me.telegramId, doneData(item)));
    row = await t.db.select().from(trackerItems).where(eq(trackerItems.id, item)).get();
    expect(row?.stage).toBe('submitted');
    expect(calls.some((c) => c.method === 'editMessageReplyMarkup')).toBe(true);
  });

  it('Remind me in 3 days stores a snooze the next runs send once', async () => {
    const me = await newUser();
    await updateProfile(t.db, me.id, { reminderChannel: 'telegram' });
    const item = await track(me.id, 'program', 101);
    await setDeadline(t.db, me.id, item, addDays(TODAY, 20));

    await handleUpdate(deps(), tap(me.telegramId, snoozeData(item)));
    const snooze = await t.db
      .select()
      .from(reminderSnoozes)
      .where(eq(reminderSnoozes.trackerItemId, item))
      .get();
    expect(snooze?.remindOn).toBe(addDays(TODAY, SNOOZE_DAYS));

    const run = (today: string) =>
      runReminders({ db: t.db, mailer: null, telegram: sender, siteUrl: SITE, today });
    await run(addDays(TODAY, 1));
    expect(sent.filter((s) => s.to === String(me.telegramId))).toHaveLength(0);
    await run(addDays(TODAY, SNOOZE_DAYS));
    const mine = sent.filter((s) => s.to === String(me.telegramId));
    expect(mine).toHaveLength(1);
    expect(mine[0]?.text).toContain('You asked me to remind you about this again.');
    expect(mine[0]?.options?.buttons?.flat().map((b) => b.text)).toEqual([
      'Submitted ✓',
      'Remind me in 3 days',
      'Open in Applications',
    ]);
    await run(addDays(TODAY, SNOOZE_DAYS));
    expect(sent.filter((s) => s.to === String(me.telegramId))).toHaveLength(1);
  });
});

describe('inline search', () => {
  it('finds universities and programs with facts and a deep link', async () => {
    const tEn = getTranslations('en');
    const results = await inlineResults(deps(), 'en', tEn, 'Demo University 1');
    const uni = results.find((r) => r.id === 'u-1');
    expect(uni?.input_message_content.message_text).toContain(
      `${SITE}/en/universities/demo-university-1`,
    );
    expect(uni?.input_message_content.message_text).toContain('Last checked');
    expect(uni?.reply_markup.inline_keyboard[0]?.[0]?.url).toBe(
      'https://t.me/myclavisbot?startapp=u-1',
    );
    expect(results.some((r) => r.id.startsWith('p-'))).toBe(true);
    // Never the unpublished university.
    expect(
      (await inlineResults(deps(), 'en', tEn, 'Demo University 9')).some((r) => r.id === 'u-9'),
    ).toBe(false);
    expect(await inlineResults(deps(), 'en', tEn, 'a')).toEqual([]);
  });

  it('answers an empty query with an Open Clavis button', async () => {
    await handleUpdate(deps(), {
      update_id: 3,
      inline_query: { id: 'q', from: { id: 46 }, query: '' },
    });
    const params = calls.find((c) => c.method === 'answerInlineQuery')?.params;
    expect(params?.['results']).toEqual([]);
    expect(params?.['button']).toMatchObject({ web_app: { url: appUrl(SITE, '/tk/search') } });
  });
});

describe('alerts', () => {
  async function thread(askerId: string) {
    const [row] = await t.db
      .insert(threads)
      .values({
        topicSlug: 'scholarships',
        title: 'How hard is it to get in?',
        body: 'Body text here',
        authorId: askerId,
        lang: 'en',
      })
      .returning({ id: threads.id });
    return row?.id ?? 0;
  }
  async function replyTo(threadId: number, authorId: string, body = 'It is fine.') {
    const [row] = await t.db
      .insert(replies)
      .values({ threadId, authorId, body })
      .returning({ id: replies.id });
    return row?.id ?? 0;
  }

  it('tells the asker about a new answer only when they opted in', async () => {
    const asker = await newUser();
    const helper = await newUser();
    const id = await thread(asker.id);
    const r = await replyTo(id, helper.id);
    expect(await notifyReply(t.db, sender, SITE, r)).toBe(false);

    await t.db.update(profiles).set({ notifyReplies: true }).where(eq(profiles.userId, asker.id));
    expect(await notifyReply(t.db, sender, SITE, r)).toBe(true);
    expect(sent[0]?.to).toBe(String(asker.telegramId));
    expect(sent[0]?.text).toContain('How hard is it to get in?');
    // Answering yourself sends nothing.
    expect(await notifyReply(t.db, sender, SITE, await replyTo(id, asker.id))).toBe(false);
  });

  it('thanks the author of the reply that helped', async () => {
    const asker = await newUser();
    const helper = await newUser();
    await t.db.update(profiles).set({ notifyReplies: true }).where(eq(profiles.userId, helper.id));
    const id = await thread(asker.id);
    const r = await replyTo(id, helper.id);
    expect(await notifyHelped(t.db, sender, SITE, r)).toBe(false); // not pinned yet
    await t.db.update(threads).set({ helpedReplyId: r }).where(eq(threads.id, id));
    expect(await notifyHelped(t.db, sender, SITE, r)).toBe(true);
    expect(sent[0]?.to).toBe(String(helper.telegramId));
  });

  it('pings admins with Telegram, with the queue size', async () => {
    const admin = await newUser();
    await t.db.update(user).set({ role: 'admin' }).where(eq(user.id, admin.id));
    expect(await notifyAdmins(t.db, sender, SITE, 'mistake')).toBe(1);
    expect(sent[0]?.text).toMatch(/^New reported mistake\. Waiting: \d+$/);
    expect(sent[0]?.options?.buttons?.[0]?.[0]).toMatchObject({ url: `${SITE}/admin/mistakes` });
  });

  it('reads the changes a student cares about from an audit diff', () => {
    expect(
      changesOf('university', { ministry_status: ['unchecked', 'approved'], website: ['a', 'b'] }),
    ).toEqual([{ kind: 'ministry', value: 'approved' }]);
    expect(
      changesOf('program', {
        application_deadline: ['2027-01-01', ''],
        tuition_amount: ['1', '2'],
      }),
    ).toEqual([{ kind: 'deadline', value: null }, { kind: 'tuition' }]);
    expect(changesOf('scholarship', { published: [true, false], deadline: ['a', 'b'] })).toEqual([
      { kind: 'unpublished' },
    ]);
    expect(changesOf('program', { name: ['a', 'b'] })).toEqual([]);
    const tEn = getTranslations('en');
    expect(changeLine(tEn, 'en', { kind: 'deadline', value: null })).toBe('Deadline not confirmed');
    expect(excerpt('a  b\n c')).toBe('a b c');
    expect(excerpt('x'.repeat(400)).length).toBe(300);
  });

  it('sends one daily digest to opted-in watchers, starting from the first run', async () => {
    const watcher = await newUser();
    const quiet = await newUser();
    await t.db.update(profiles).set({ notifyChanges: true }).where(eq(profiles.userId, watcher.id));
    for (const u of [watcher, quiet]) {
      await t.db.insert(savedItems).values({ userId: u.id, itemType: 'university', itemId: 2 });
    }
    await t.db.delete(settings).where(eq(settings.key, WATCH_SINCE_KEY));
    const start = new Date('2026-12-01T04:00:00Z');
    expect(await runWatchDigest({ db: t.db, telegram: sender, siteUrl: SITE, now: start })).toEqual(
      { sent: 0, failed: 0 },
    );

    await t.db.insert(auditLog).values({
      adminId: null,
      action: 'update',
      entityType: 'university',
      entityId: '2',
      diff: { ministry_status: ['unchecked', 'not_listed'] },
      createdAt: new Date('2026-12-01T10:00:00Z'),
    });
    const next = new Date('2026-12-02T04:00:00Z');
    expect(await runWatchDigest({ db: t.db, telegram: sender, siteUrl: SITE, now: next })).toEqual({
      sent: 1,
      failed: 0,
    });
    expect(sent[0]?.to).toBe(String(watcher.telegramId));
    expect(sent[0]?.text).toContain('Ministry status: Not on the Ministry list');
    expect(sent[0]?.text).toContain(`${SITE}/en/universities/demo-university-2`);
    // Already looked at: the next run sends nothing.
    expect(
      await runWatchDigest({
        db: t.db,
        telegram: sender,
        siteUrl: SITE,
        now: new Date('2026-12-03T04:00:00Z'),
      }),
    ).toEqual({ sent: 0, failed: 0 });
  });
});

describe('bot setup', () => {
  it('sets the webhook with the secret and every text within Telegram limits', () => {
    const calls = setupCalls('https://clavis.test/', 'a-secret-of-sixteen-chars');
    expect(calls[0]).toEqual([
      'setWebhook',
      expect.objectContaining({
        url: 'https://clavis.test/api/telegram/webhook',
        secret_token: 'a-secret-of-sixteen-chars',
      }),
    ]);
    const commandSets = calls.filter(([m]) => m === 'setMyCommands');
    expect(commandSets.map(([, p]) => p['language_code'])).toEqual([undefined, 'ru', 'en']);
    for (const [, params] of commandSets) {
      const list = params['commands'] as { command: string; description: string }[];
      expect(list.map((c) => c.command)).toEqual([...COMMANDS]);
      for (const c of list) expect(c.description.length).toBeLessThanOrEqual(LIMITS.command);
    }
    for (const [method, params] of calls) {
      if (method === 'setMyDescription')
        expect(String(params['description']).length).toBeLessThanOrEqual(LIMITS.description);
      if (method === 'setMyShortDescription')
        expect(String(params['short_description']).length).toBeLessThanOrEqual(
          LIMITS.shortDescription,
        );
    }
    expect(() => setupCalls('http://localhost:4321', 'a-secret-of-sixteen-chars')).toThrow();
    expect(() => setupCalls('https://clavis.test', 'short')).toThrow();
  });
});

describe('inbox: plain messages to the Clavis team', () => {
  const ADMIN = 700_000_001;
  const VISITOR = 700_000_002;
  let nextId = 1000;
  let allow = true;
  let failFor: number | null = null;

  function inboxDeps(admins: string[] = [String(ADMIN)]): BotDeps {
    return {
      ...deps(),
      api: async (method, params) => {
        calls.push({ method, params });
        if (failFor !== null && params['chat_id'] === String(failFor)) throw new Error('403');
        nextId += 1;
        return { message_id: nextId };
      },
      inbox: { admins: async () => admins, allow: async () => allow },
    };
  }

  const plain = (from: number, text: string, extra: Record<string, unknown> = {}): Update =>
    updateSchema.parse({
      update_id: 3,
      message: {
        message_id: 50,
        from: { id: from, first_name: 'Aýna', username: 'ayna', language_code: 'ru' },
        chat: { id: from, type: 'private' },
        text,
        ...extra,
      },
    });

  beforeEach(() => {
    allow = true;
    failFor = null;
  });

  it("a visitor's message goes to the admin with who sent it; the visitor hears once a day", async () => {
    await handleUpdate(inboxDeps(), plain(VISITOR, 'Is METU approved?'));
    expect(calls[0]).toMatchObject({ method: 'sendMessage', params: { chat_id: String(ADMIN) } });
    expect(String(calls[0]?.params['text'])).toContain('Aýna @ayna');
    expect(calls[1]).toMatchObject({
      method: 'copyMessage',
      params: { chat_id: String(ADMIN), from_chat_id: String(VISITOR), message_id: 50 },
    });
    expect(calls[2]).toMatchObject({ method: 'sendMessage', params: { chat_id: String(VISITOR) } });
    expect(calls[2]?.params['text']).toBe(getTranslations('ru')('bot.received'));

    calls.length = 0;
    await handleUpdate(inboxDeps(), plain(VISITOR, 'One more thing'));
    expect(calls.map((c) => c.params['chat_id'])).toEqual([String(ADMIN), String(ADMIN)]);
  });

  it("an admin's reply goes back to the visitor; other admin messages get the help line", async () => {
    const copies: number[] = [];
    const watching = inboxDeps();
    await handleUpdate(
      {
        ...watching,
        api: async (method, params) => {
          const result = await watching.api(method, params);
          if (method === 'copyMessage') copies.push((result as { message_id: number }).message_id);
          return result;
        },
      },
      plain(VISITOR + 10, 'Hello'),
    );
    const copied = copies[0];
    calls.length = 0;
    await handleUpdate(
      inboxDeps(),
      plain(ADMIN, 'Yes, it is.', { reply_to_message: { message_id: copied } }),
    );
    expect(calls[0]).toMatchObject({
      method: 'copyMessage',
      params: { chat_id: String(VISITOR + 10), from_chat_id: String(ADMIN), message_id: 50 },
    });
    expect(calls[1]?.params['text']).toBe(getTranslations('ru')('bot.admin.sent'));

    calls.length = 0;
    await handleUpdate(inboxDeps(), plain(ADMIN, 'hi'));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.params['text']).toBe(getTranslations('ru')('bot.admin.help'));
  });

  it('commands stay commands, and are never forwarded', async () => {
    await handleUpdate(inboxDeps(), plain(VISITOR, '/help'));
    expect(calls.map((c) => c.params['chat_id'])).toEqual([VISITOR]);
    calls.length = 0;
    await handleUpdate(inboxDeps(), plain(VISITOR, '/nosuchcommand'));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.params['text']).toBe(getTranslations('ru')('bot.unknown'));
  });

  it('/start mentions writing to the team only when the inbox is on', async () => {
    await handleUpdate(inboxDeps(), plain(VISITOR, '/start'));
    expect(String(lastSend()?.['text'])).toContain(getTranslations('ru')('bot.start.contact'));
    await handleUpdate(deps(), plain(VISITOR, '/start'));
    expect(String(lastSend()?.['text'])).not.toContain(getTranslations('ru')('bot.start.contact'));
  });

  it('rate-limited messages are dropped; with no admin able to receive, the visitor is told', async () => {
    allow = false;
    await handleUpdate(inboxDeps(), plain(VISITOR + 20, 'spam'));
    expect(calls).toHaveLength(0);

    allow = true;
    failFor = ADMIN;
    await handleUpdate(inboxDeps(), plain(VISITOR + 21, 'hello'));
    expect(calls.at(-1)?.params['text']).toBe(getTranslations('ru')('bot.unavailable'));

    calls.length = 0;
    await handleUpdate(inboxDeps([]), plain(VISITOR + 22, 'hello'));
    expect(calls.at(-1)?.params['text']).toBe(getTranslations('ru')('bot.unavailable'));
  });

  it('finds admins by their Telegram sign-in', async () => {
    const admin = await newUser();
    await t.db.update(user).set({ role: 'admin' }).where(eq(user.id, admin.id));
    const student = await newUser();
    const admins = await telegramAdmins(t.db);
    expect(admins).toContain(String(admin.telegramId));
    expect(admins).not.toContain(String(student.telegramId));
  });
});
