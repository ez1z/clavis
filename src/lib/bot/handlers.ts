/**
 * What @myclavisbot does with each update from the webhook
 * (docs/superpowers/specs/2026-12-18-telegram-bot-design.md).
 *
 * - Commands, in private chats only: /start [deep link], /help, /privacy,
 *   /language, /deadlines, /settings. Anything else gets a short "I don't
 *   chat" and an Open Clavis button. There is no AI chat, on purpose.
 * - Buttons (callback queries): language, alert switches, and the Submitted ✓
 *   and Remind me in 3 days buttons under a deadline reminder.
 * - Inline queries: lib/bot/inline.ts.
 *
 * The student is found by their Telegram id in `account` (provider
 * 'telegram'), the same link the reminders use. Someone who has never opened
 * the Mini App has no account yet: the bot asks them to open it once.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { isLang, LANG_NAMES, LANGS, type Lang } from '../../i18n/config.ts';
import { getTranslations, type Translate } from '../../i18n/index.ts';
import { ensureProfile, updateProfile } from '../account.ts';
import { addDays, daysBetween } from '../dates.ts';
import type { Db } from '../db/client.ts';
import { profiles, reminderSnoozes, trackerItems } from '../db/schema.ts';
import { formatDate } from '../format.ts';
import { byDeadline, isOpenStage, listTracker, OPEN_STAGES, setStage } from '../tracker.ts';
import { messageParams, type InlineButton } from '../telegram-bot.ts';
import { langKey, openButton, whoIs, type BotDeps, type Who } from './context.ts';
import { handleInbox } from './inbox.ts';
import { answerInline } from './inline.ts';
import { decodeStartParam, startPath } from './start-param.ts';
import { parseCommand, type CallbackQuery, type Message, type Update } from './updates.ts';

/** How many days "Remind me in 3 days" waits. */
export const SNOOZE_DAYS = 3;
/** At most this many lines in /deadlines. */
export const DEADLINES_SHOWN = 8;

async function send(
  deps: BotDeps,
  chatId: number | string,
  text: string,
  buttons?: InlineButton[][],
) {
  await deps.api('sendMessage', messageParams(chatId, text, buttons ? { buttons } : {}));
}

export async function handleUpdate(deps: BotDeps, update: Update): Promise<void> {
  if (update.message) return handleMessage(deps, update.message);
  if (update.callback_query) return handleCallback(deps, update.callback_query);
  if (update.inline_query) return answerInline(deps, update.inline_query);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async function handleMessage(deps: BotDeps, message: Message): Promise<void> {
  // Groups and channels: the bot only answers inline there, never to messages.
  if (message.chat.type !== 'private' || !message.from || message.from.is_bot) return;
  const who = await whoIs(deps, message.from);
  const chat = message.chat.id;
  const command = parseCommand(message.text, deps.botUsername);

  if (!command) {
    // A plain message goes to the Clavis team; a mistyped command gets the help line.
    if (deps.inbox && deps.kv && !message.text?.trim().startsWith('/')) {
      await handleInbox(deps, deps.inbox, deps.kv, message, who);
      return;
    }
    return send(deps, chat, who.t('bot.unknown'), [[openButton(deps, who)]]);
  }

  switch (command.command) {
    case 'start':
      return start(deps, who, chat, command.arg);
    case 'help':
      return send(
        deps,
        chat,
        [who.t('bot.help.body', { bot: botName(deps) }), '', who.t('bot.start.commands')].join(
          '\n',
        ),
        [[openButton(deps, who)]],
      );
    case 'privacy':
      return send(deps, chat, who.t('bot.privacy.body'), [
        [{ text: who.t('bot.privacy.button'), url: `${deps.siteUrl}/${who.lang}/privacy` }],
      ]);
    case 'language':
      return send(deps, chat, who.t('bot.language.choose'), [languageRow()]);
    case 'deadlines':
      return deadlines(deps, who, chat);
    case 'settings':
      return settings(deps, who, chat);
    default:
      return send(deps, chat, who.t('bot.unknown'), [[openButton(deps, who)]]);
  }
}

const botName = (deps: BotDeps) => deps.botUsername ?? 'myclavisbot';

async function start(deps: BotDeps, who: Who, chat: number, arg: string): Promise<void> {
  const target = decodeStartParam(arg);
  if (target) {
    const path = await startPath(deps.db, who.lang, target);
    if (path) {
      return send(deps, chat, who.t('bot.start.welcome'), [
        [openButton(deps, who, path, who.t('bot.openPage'))],
      ]);
    }
    return send(deps, chat, who.t('bot.start.notFound'), [[openButton(deps, who)]]);
  }
  const text = [
    who.t('bot.start.welcome'),
    '',
    ...(deps.inbox ? [who.t('bot.start.contact'), ''] : []),
    who.t('bot.start.commands'),
    '',
    who.t('bot.start.inlineTip', { bot: botName(deps) }),
  ].join('\n');
  return send(deps, chat, text, [[openButton(deps, who)]]);
}

function languageRow(): InlineButton[] {
  return LANGS.map((lang) => ({ text: LANG_NAMES[lang], callback_data: `lang:${lang}` }));
}

async function notLinked(deps: BotDeps, who: Who, chat: number | string): Promise<void> {
  return send(deps, chat, who.t('bot.notLinked'), [[openButton(deps, who)]]);
}

/** Lines for /deadlines: open applications, soonest first, unknown dates last. */
export async function deadlineLines(deps: BotDeps, userId: string, lang: Lang): Promise<string[]> {
  const t = getTranslations(lang);
  const items = (await listTracker(deps.db, userId, lang))
    .filter((item) => isOpenStage(item.stage))
    .filter((item) => item.deadline === null || item.deadline >= deps.today)
    .sort(byDeadline)
    .slice(0, DEADLINES_SHOWN);
  return items.map((item) => {
    const name = item.provider ? `${item.name.text} · ${item.provider.text}` : item.name.text;
    if (!item.deadline) return t('bot.deadlines.noDate', { name });
    const n = daysBetween(deps.today, item.deadline);
    if (n === 0) return t('bot.deadlines.today', { name });
    return t('bot.deadlines.item', { name, date: formatDate(lang, item.deadline), n });
  });
}

async function deadlines(deps: BotDeps, who: Who, chat: number): Promise<void> {
  if (!who.userId) return notLinked(deps, who, chat);
  const lines = await deadlineLines(deps, who.userId, who.lang);
  const text =
    lines.length === 0
      ? who.t('bot.deadlines.none')
      : [who.t('bot.deadlines.title'), '', ...lines.map((line) => `• ${line}`)].join('\n');
  return send(deps, chat, text, [
    [openButton(deps, who, `/${who.lang}/my/tracker`, who.t('bot.deadlines.open'))],
  ]);
}

// ---------------------------------------------------------------------------
// Settings: what the bot may send
// ---------------------------------------------------------------------------

export const SWITCHES = ['rem', 'rep', 'chg'] as const;
export type Switch = (typeof SWITCHES)[number];

interface SwitchState {
  rem: boolean;
  rep: boolean;
  chg: boolean;
}

async function switchState(db: Db, userId: string, lang: Lang): Promise<SwitchState> {
  const profile = await ensureProfile(db, userId, lang);
  return {
    rem: profile.reminderChannel === 'telegram',
    rep: profile.notifyReplies,
    chg: profile.notifyChanges,
  };
}

export function settingsKeyboard(t: Translate, state: SwitchState): InlineButton[][] {
  const row = (key: Switch, label: string): InlineButton[] => [
    { text: `${state[key] ? '✅' : '⬜'} ${label}`, callback_data: `set:${key}` },
  ];
  return [
    row('rem', t('bot.settings.reminders')),
    row('rep', t('bot.settings.replies')),
    row('chg', t('bot.settings.changes')),
  ];
}

async function settings(deps: BotDeps, who: Who, chat: number): Promise<void> {
  if (!who.userId) return notLinked(deps, who, chat);
  const state = await switchState(deps.db, who.userId, who.lang);
  return send(deps, chat, who.t('bot.settings.title'), settingsKeyboard(who.t, state));
}

/** Flips one switch; email reminders count as off here and become Telegram ones. */
export async function toggleSwitch(
  db: Db,
  userId: string,
  lang: Lang,
  key: Switch,
): Promise<SwitchState> {
  const state = await switchState(db, userId, lang);
  if (key === 'rem')
    await updateProfile(db, userId, { reminderChannel: state.rem ? 'none' : 'telegram' });
  if (key === 'rep')
    await db.update(profiles).set({ notifyReplies: !state.rep }).where(eq(profiles.userId, userId));
  if (key === 'chg')
    await db.update(profiles).set({ notifyChanges: !state.chg }).where(eq(profiles.userId, userId));
  return { ...state, [key]: !state[key] };
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

/** The item, if it is this student's and still before submission. */
async function openItemOf(db: Db, userId: string, itemId: number): Promise<boolean> {
  const row = await db
    .select({ id: trackerItems.id })
    .from(trackerItems)
    .where(
      and(
        eq(trackerItems.id, itemId),
        eq(trackerItems.userId, userId),
        inArray(trackerItems.stage, [...OPEN_STAGES]),
      ),
    )
    .get();
  return row !== undefined;
}

async function handleCallback(deps: BotDeps, query: CallbackQuery): Promise<void> {
  const who = await whoIs(deps, query.from);
  const data = query.data ?? '';
  const chatId = query.message?.chat.id;
  const messageId = query.message?.message_id;
  const answer = (text?: string) =>
    deps.api('answerCallbackQuery', { callback_query_id: query.id, ...(text ? { text } : {}) });
  const dropButtons = () =>
    chatId !== undefined && messageId !== undefined
      ? deps.api('editMessageReplyMarkup', {
          chat_id: chatId,
          message_id: messageId,
          reply_markup: { inline_keyboard: [] },
        })
      : Promise.resolve();

  const lang = /^lang:(tk|ru|en)$/.exec(data)?.[1];
  if (lang && isLang(lang)) {
    if (who.userId) {
      await ensureProfile(deps.db, who.userId, lang);
      await updateProfile(deps.db, who.userId, { preferredLang: lang });
    }
    await deps.kv?.put(langKey(who.telegramId), lang, { expirationTtl: 60 * 60 * 24 * 365 });
    const t = getTranslations(lang);
    if (chatId !== undefined && messageId !== undefined) {
      await deps.api('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text: t('bot.language.set'),
      });
    }
    await answer();
    return;
  }

  if (!who.userId) {
    await answer(who.t('bot.notLinked'));
    return;
  }
  const userId = who.userId;

  const toggle = /^set:(rem|rep|chg)$/.exec(data)?.[1] as Switch | undefined;
  if (toggle) {
    const state = await toggleSwitch(deps.db, userId, who.lang, toggle);
    if (chatId !== undefined && messageId !== undefined) {
      await deps.api('editMessageReplyMarkup', {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: settingsKeyboard(who.t, state) },
      });
    }
    await answer();
    return;
  }

  const reminder = /^(rd|rs):([1-9][0-9]{0,9})$/.exec(data);
  if (reminder) {
    const itemId = Number(reminder[2]);
    if (!(await openItemOf(deps.db, userId, itemId))) {
      await dropButtons();
      await answer(who.t('bot.reminder.gone'));
      return;
    }
    if (reminder[1] === 'rd') {
      await setStage(deps.db, userId, itemId, 'submitted');
      await deps.db.delete(reminderSnoozes).where(eq(reminderSnoozes.trackerItemId, itemId));
      await dropButtons();
      await answer(who.t('bot.reminder.doneOk'));
      return;
    }
    const remindOn = addDays(deps.today, SNOOZE_DAYS);
    await deps.db
      .insert(reminderSnoozes)
      .values({ trackerItemId: itemId, remindOn })
      .onConflictDoUpdate({ target: reminderSnoozes.trackerItemId, set: { remindOn } });
    await answer(who.t('bot.reminder.snoozeOk', { date: formatDate(who.lang, remindOn) }));
    return;
  }

  await answer();
}
