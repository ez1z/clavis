/**
 * The bot's inbox: what people write to @myclavisbot goes to the Clavis team.
 *
 * Telegram calls /api/telegram/webhook for each new message (set up once with
 * `setWebhook` and a secret token). A message from anyone who isn't an admin is
 * copied to every admin who signed in to Clavis with Telegram and has opened the
 * bot, under a line that says who sent it. An admin answers by replying to either
 * of those two messages; the bot copies the reply back to the sender.
 *
 * To route a reply, the bot keeps "this admin message came from that chat" in KV
 * for REPLY_DAYS. Nothing else is stored: the message itself stays in Telegram.
 * Commands such as /start are answered with a short note and not forwarded.
 */
import { z } from 'zod';
import { getTranslations, type Lang } from '../i18n';
import { langFromTelegram } from './auth/telegram.ts';

export const REPLY_DAYS = 30;
export const REPLY_KEY_PREFIX = 'tg-inbox:';
const ACK_KEY_PREFIX = 'tg-inbox-ack:';
const ACK_SECONDS = 24 * 60 * 60;

const tgUser = z.object({
  id: z.number().int(),
  is_bot: z.boolean().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  username: z.string().optional(),
  language_code: z.string().optional(),
});

const tgMessage = z.object({
  message_id: z.number().int(),
  chat: z.object({ id: z.number().int(), type: z.string() }),
  from: tgUser.optional(),
  text: z.string().optional(),
  reply_to_message: z.object({ message_id: z.number().int() }).optional(),
});

export const telegramUpdate = z.object({
  update_id: z.number().int(),
  message: tgMessage.optional(),
});

export type TelegramUpdate = z.infer<typeof telegramUpdate>;
type TgMessage = z.infer<typeof tgMessage>;

/** A Bot API call: method name and JSON body in, `result` out (throws on `ok: false`). */
export type BotCall = (method: string, body: Record<string, unknown>) => Promise<unknown>;

export interface InboxStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface InboxDeps {
  /** Telegram user ids of the admins who signed in with Telegram. */
  admins: () => Promise<string[]>;
  call: BotCall;
  store: InboxStore;
  /** Rate limit per sender; false drops the message. */
  allow: (chatId: string) => Promise<boolean>;
}

export type InboxResult =
  | 'ignored'
  | 'command'
  | 'forwarded'
  | 'no-admins'
  | 'limited'
  | 'replied'
  | 'reply-failed'
  | 'admin-help';

function senderLine(message: TgMessage): string {
  const from = message.from;
  const name = [from?.first_name, from?.last_name].filter(Boolean).join(' ').trim();
  const handle = from?.username ? `@${from.username}` : '';
  return [name, handle].filter(Boolean).join(' ') || String(message.chat.id);
}

function langOf(message: TgMessage): Lang {
  return langFromTelegram(message.from?.language_code) ?? 'tk';
}

const replyKey = (adminChat: string, messageId: number) =>
  `${REPLY_KEY_PREFIX}${adminChat}:${messageId}`;

function messageIdOf(result: unknown): number | null {
  const id = (result as { message_id?: unknown } | null)?.message_id;
  return typeof id === 'number' ? id : null;
}

async function say(call: BotCall, chatId: string, text: string): Promise<unknown> {
  return call('sendMessage', {
    chat_id: chatId,
    text,
    link_preview_options: { is_disabled: true },
  });
}

async function fromAdmin(message: TgMessage, chatId: string, deps: InboxDeps) {
  const t = getTranslations(langOf(message));
  const repliedTo = message.reply_to_message?.message_id;
  const target = repliedTo ? await deps.store.get(replyKey(chatId, repliedTo)) : null;
  if (!target) {
    await say(deps.call, chatId, t('bot.admin.help'));
    return 'admin-help' as const;
  }
  try {
    await deps.call('copyMessage', {
      chat_id: target,
      from_chat_id: chatId,
      message_id: message.message_id,
    });
  } catch (error) {
    console.warn('[clavis bot] reply not delivered', error);
    await say(deps.call, chatId, t('bot.admin.failed'));
    return 'reply-failed' as const;
  }
  await say(deps.call, chatId, t('bot.admin.sent'));
  return 'replied' as const;
}

async function fromVisitor(message: TgMessage, chatId: string, deps: InboxDeps) {
  const t = getTranslations(langOf(message));
  if (message.text?.startsWith('/')) {
    await say(deps.call, chatId, t('bot.welcome'));
    return 'command' as const;
  }
  if (!(await deps.allow(chatId))) return 'limited' as const;

  const admins = (await deps.admins()).filter((id) => id !== chatId);
  let delivered = 0;
  for (const admin of admins) {
    try {
      const adminT = getTranslations('en');
      const header = await say(
        deps.call,
        admin,
        adminT('bot.admin.from', { from: senderLine(message) }),
      );
      const copy = await deps.call('copyMessage', {
        chat_id: admin,
        from_chat_id: chatId,
        message_id: message.message_id,
      });
      const ttl = REPLY_DAYS * 24 * 60 * 60;
      for (const id of [messageIdOf(header), messageIdOf(copy)]) {
        if (id !== null) await deps.store.put(replyKey(admin, id), chatId, { expirationTtl: ttl });
      }
      delivered += 1;
    } catch (error) {
      // Usually the admin hasn't opened the bot yet (403). The others still get it.
      console.warn('[clavis bot] message not forwarded to an admin', error);
    }
  }
  if (delivered === 0) {
    console.warn('[clavis bot] no admin could receive a message');
    await say(deps.call, chatId, t('bot.unavailable'));
    return 'no-admins' as const;
  }
  const ackKey = ACK_KEY_PREFIX + chatId;
  if ((await deps.store.get(ackKey)) === null) {
    await deps.store.put(ackKey, '1', { expirationTtl: ACK_SECONDS });
    await say(deps.call, chatId, t('bot.received'));
  }
  return 'forwarded' as const;
}

/** Handles one webhook update. Only private chats with a person are handled. */
export async function handleUpdate(update: TelegramUpdate, deps: InboxDeps): Promise<InboxResult> {
  const message = update.message;
  if (!message || message.chat.type !== 'private' || message.from?.is_bot) return 'ignored';
  const chatId = String(message.chat.id);
  if ((await deps.admins()).includes(chatId)) {
    if (message.text?.startsWith('/')) {
      await say(deps.call, chatId, getTranslations(langOf(message))('bot.admin.help'));
      return 'admin-help';
    }
    return fromAdmin(message, chatId, deps);
  }
  return fromVisitor(message, chatId, deps);
}

/** Bot API caller with the token; the token is in the URL, so errors never include it. */
export function botCaller(botToken: string, fetchFn: typeof fetch = fetch): BotCall {
  return async (method, body) => {
    const response = await fetchFn(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await response.json().catch(() => null)) as {
      ok?: boolean;
      result?: unknown;
      description?: string;
    } | null;
    if (!response.ok || !data?.ok) {
      throw new Error(
        `Telegram ${method} ${response.status}: ${data?.description ?? 'no description'}`,
      );
    }
    return data.result;
  };
}

/** Compares the webhook secret header without leaking timing. */
export function secretMatches(given: string | null, expected: string | undefined): boolean {
  if (!expected || !given || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
