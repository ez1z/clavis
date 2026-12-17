/**
 * The bot's inbox: plain messages people write to @myclavisbot go to the Clavis team.
 *
 * Commands are handled in handlers.ts; any other private message lands here. A
 * message from anyone who isn't an admin is copied to every admin who signed in to
 * Clavis with Telegram and has opened the bot, under a line that says who sent it.
 * An admin answers by replying to either of those two messages; the bot copies the
 * reply back to the sender.
 *
 * To route a reply, the bot keeps "this admin message came from that chat" in KV
 * for REPLY_DAYS. Nothing else is stored: the message itself stays in Telegram.
 */
import { and, eq } from 'drizzle-orm';
import { getTranslations } from '../../i18n/index.ts';
import type { Db } from '../db/client.ts';
import { account, user } from '../db/schema.ts';
import { messageParams } from '../telegram-bot.ts';
import type { BotDeps, Who } from './context.ts';
import type { Message } from './updates.ts';

export const REPLY_DAYS = 30;
export const REPLY_KEY_PREFIX = 'tg-inbox:';
export const ACK_KEY_PREFIX = 'tg-inbox-ack:';
const ACK_SECONDS = 24 * 60 * 60;

export interface Inbox {
  /** Telegram ids of the admins who signed in to Clavis with Telegram. */
  admins: () => Promise<string[]>;
  /** Per-sender limit on forwarded messages; false drops the message. */
  allow: (chatId: string) => Promise<boolean>;
}

export type InboxResult =
  'forwarded' | 'no-admins' | 'limited' | 'replied' | 'reply-failed' | 'admin-help';

/** Admins who signed in with Telegram, as Telegram chat ids. */
export async function telegramAdmins(db: Db): Promise<string[]> {
  const rows = await db
    .select({ telegramId: account.accountId })
    .from(account)
    .innerJoin(user, eq(account.userId, user.id))
    .where(and(eq(account.providerId, 'telegram'), eq(user.role, 'admin')));
  return rows.map((row) => row.telegramId);
}

function senderLine(message: Message): string {
  const from = message.from;
  const name = [from?.first_name, from?.last_name].filter(Boolean).join(' ').trim();
  const handle = from?.username ? `@${from.username}` : '';
  return [name, handle].filter(Boolean).join(' ') || String(message.chat.id);
}

const replyKey = (adminChat: string, messageId: number) =>
  `${REPLY_KEY_PREFIX}${adminChat}:${messageId}`;

function messageIdOf(result: unknown): number | null {
  const id = (result as { message_id?: unknown } | null)?.message_id;
  return typeof id === 'number' ? id : null;
}

const say = (deps: BotDeps, chatId: string, text: string) =>
  deps.api('sendMessage', messageParams(chatId, text));

async function fromAdmin(
  deps: BotDeps,
  kv: KVNamespace,
  message: Message,
  chatId: string,
  who: Who,
): Promise<InboxResult> {
  const repliedTo = message.reply_to_message?.message_id;
  const target = repliedTo ? await kv.get(replyKey(chatId, repliedTo)) : null;
  if (!target) {
    await say(deps, chatId, who.t('bot.admin.help'));
    return 'admin-help';
  }
  try {
    await deps.api('copyMessage', {
      chat_id: target,
      from_chat_id: chatId,
      message_id: message.message_id,
    });
  } catch (error) {
    console.warn(`[clavis bot] reply not delivered: ${String(error)}`);
    await say(deps, chatId, who.t('bot.admin.failed'));
    return 'reply-failed';
  }
  await say(deps, chatId, who.t('bot.admin.sent'));
  return 'replied';
}

async function fromVisitor(
  deps: BotDeps,
  inbox: Inbox,
  kv: KVNamespace,
  admins: string[],
  message: Message,
  chatId: string,
  who: Who,
): Promise<InboxResult> {
  if (!(await inbox.allow(chatId))) return 'limited';

  const adminT = getTranslations('en');
  const ttl = REPLY_DAYS * 24 * 60 * 60;
  let delivered = 0;
  for (const admin of admins) {
    try {
      const header = await say(
        deps,
        admin,
        adminT('bot.admin.from', { from: senderLine(message) }),
      );
      const copy = await deps.api('copyMessage', {
        chat_id: admin,
        from_chat_id: chatId,
        message_id: message.message_id,
      });
      for (const id of [messageIdOf(header), messageIdOf(copy)]) {
        if (id !== null) await kv.put(replyKey(admin, id), chatId, { expirationTtl: ttl });
      }
      delivered += 1;
    } catch (error) {
      // Usually the admin hasn't opened the bot yet (403). The others still get it.
      console.warn(`[clavis bot] message not forwarded to an admin: ${String(error)}`);
    }
  }
  if (delivered === 0) {
    console.warn('[clavis bot] no admin could receive a message');
    await say(deps, chatId, who.t('bot.unavailable'));
    return 'no-admins';
  }
  const ackKey = ACK_KEY_PREFIX + chatId;
  if ((await kv.get(ackKey)) === null) {
    await kv.put(ackKey, '1', { expirationTtl: ACK_SECONDS });
    await say(deps, chatId, who.t('bot.received'));
  }
  return 'forwarded';
}

/** A private, non-command message from a person: to the team, or an admin's answer back. */
export async function handleInbox(
  deps: BotDeps,
  inbox: Inbox,
  kv: KVNamespace,
  message: Message,
  who: Who,
): Promise<InboxResult> {
  const chatId = String(message.chat.id);
  const admins = await inbox.admins();
  if (admins.includes(chatId)) return fromAdmin(deps, kv, message, chatId, who);
  return fromVisitor(
    deps,
    inbox,
    kv,
    admins.filter((id) => id !== chatId),
    message,
    chatId,
    who,
  );
}
