/**
 * Who the bot is talking to, and the deps every bot handler gets.
 */
import { and, eq } from 'drizzle-orm';
import { isLang, type Lang } from '../../i18n/config.ts';
import { getTranslations, type Translate } from '../../i18n/index.ts';
import { langFromTelegram } from '../auth/telegram.ts';
import type { Db } from '../db/client.ts';
import { account, profiles } from '../db/schema.ts';
import type { BotApi, InlineButton } from '../telegram-bot.ts';
import type { Inbox } from './inbox.ts';
import type { TelegramUser } from './updates.ts';

export interface BotDeps {
  db: Db;
  api: BotApi;
  /** Keeps the language of people without an account yet. */
  kv?: KVNamespace | null;
  /** e.g. https://clavis.example, no trailing slash. */
  siteUrl: string;
  botUsername: string | null;
  /** Today in Ashgabat, `YYYY-MM-DD`. */
  today: string;
  /** Plain messages go to the Clavis team (lib/bot/inbox.ts); needs `kv` too. */
  inbox?: Inbox | null;
}

/** KV: the language picked in /language by someone without an account yet. */
export const langKey = (telegramId: string) => `bot:lang:${telegramId}`;

export interface Who {
  telegramId: string;
  userId: string | null;
  lang: Lang;
  t: Translate;
}

/** The Clavis user behind a Telegram id, if they have signed in with Telegram before. */
export async function userIdOf(db: Db, telegramId: string): Promise<string | null> {
  const row = await db
    .select({ userId: account.userId })
    .from(account)
    .where(and(eq(account.providerId, 'telegram'), eq(account.accountId, telegramId)))
    .get();
  return row?.userId ?? null;
}

/** Profile language, else the one picked in /language, else Telegram's, else Turkmen. */
export async function whoIs(deps: BotDeps, from: TelegramUser): Promise<Who> {
  const telegramId = String(from.id);
  const userId = await userIdOf(deps.db, telegramId);
  let lang: Lang | null = null;
  if (userId) {
    const row = await deps.db
      .select({ lang: profiles.preferredLang })
      .from(profiles)
      .where(eq(profiles.userId, userId))
      .get();
    lang = row?.lang ?? null;
  }
  if (!lang && deps.kv) {
    const saved = await deps.kv.get(langKey(telegramId));
    if (isLang(saved)) lang = saved;
  }
  lang ??= langFromTelegram(from.language_code) ?? 'tk';
  return { telegramId, userId, lang, t: getTranslations(lang) };
}

/** A same-site path opened inside the Mini App (`/tg` signs in, then goes there). */
export function appUrl(siteUrl: string, path: string): string {
  return `${siteUrl}/tg?next=${encodeURIComponent(path)}`;
}

export function openButton(
  deps: BotDeps,
  who: Who,
  path = `/${who.lang}`,
  text?: string,
): InlineButton {
  return { text: text ?? who.t('bot.open'), web_app: { url: appUrl(deps.siteUrl, path) } };
}
