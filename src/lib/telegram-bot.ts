/**
 * The Clavis bot (@myclavisbot) talking to Telegram's Bot API.
 *
 * What the bot sends (docs/superpowers/specs/2026-12-18-telegram-bot-design.md):
 * deadline reminders, the two opt-in alerts (replies, changes), admin alerts,
 * and answers to what a student sends it. Nothing else.
 *
 * - Production: the Bot API, with the bot token from Wrangler secrets.
 * - Local: printed to the console and kept in the dev mailbox, like email.
 *   Nothing reaches Telegram, and the made-up local token is never used.
 *
 * A bot can only write to someone who has opened its chat and pressed Start
 * (or allowed it from the Mini App). Telegram answers 403 otherwise.
 */
import { DEV_MAILBOX_PREFIX, type DevMailboxEntry } from './email.ts';

export const TELEGRAM_API = 'https://api.telegram.org';

export class TelegramSendError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** One inline keyboard button: a link, a Mini App page, or a callback to the bot. */
export type InlineButton =
  | { text: string; url: string }
  | { text: string; web_app: { url: string } }
  | { text: string; callback_data: string };

export interface SendOptions {
  /** Rows of inline buttons under the message. */
  buttons?: InlineButton[][];
}

/** Sends a bot message to a Telegram user id. */
export type TelegramSender = (chatId: string, text: string, options?: SendOptions) => Promise<void>;

/** Any Bot API method; resolves with `result`, throws TelegramSendError otherwise. */
export type BotApi = (method: string, params: Record<string, unknown>) => Promise<unknown>;

/** `sendMessage` parameters shared by every message the bot sends. */
export function messageParams(
  chatId: string | number,
  text: string,
  options: SendOptions = {},
): Record<string, unknown> {
  return {
    chat_id: chatId,
    text,
    link_preview_options: { is_disabled: true },
    ...(options.buttons && options.buttons.length > 0
      ? { reply_markup: { inline_keyboard: options.buttons } }
      : {}),
  };
}

export function botApi(botToken: string, fetchFn: typeof fetch = fetch): BotApi {
  return async (method, params) => {
    if (!/^[a-zA-Z]+$/.test(method)) throw new TelegramSendError(`Bad method ${method}`, 0);
    const response = await fetchFn(`${TELEGRAM_API}/bot${botToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const body = (await response.json().catch(() => null)) as {
      ok?: boolean;
      result?: unknown;
      description?: string;
    } | null;
    if (response.ok && body?.ok !== false) return body?.result ?? null;
    // The token is in the URL: never put the URL in the error.
    throw new TelegramSendError(
      `Telegram ${method} ${response.status}: ${body?.description ?? 'no description'}`,
      response.status,
    );
  };
}

/** A sender on top of any Bot API (real or the local stand-in). */
export function senderOf(api: BotApi): TelegramSender {
  return async (chatId, text, options) => {
    if (!/^\d{1,20}$/.test(chatId))
      throw new TelegramSendError(`Not a Telegram user id: ${chatId}`, 0);
    await api('sendMessage', messageParams(chatId, text, options));
  };
}

export function botSender(botToken: string, fetchFn: typeof fetch = fetch): TelegramSender {
  return senderOf(botApi(botToken, fetchFn));
}

/** Local stand-in: the console, plus the dev mailbox (`/api/dev/mailbox?to=tg-<id>`) for tests. */
export const DEV_TELEGRAM_PREFIX = 'tg-';

/** Button rows as text lines, so tests and the console can see them. */
function buttonLines(markup: unknown): string[] {
  const rows = (markup as { inline_keyboard?: InlineButton[][] } | undefined)?.inline_keyboard;
  if (!Array.isArray(rows)) return [];
  return rows.map(
    (row) =>
      `[${row
        .map((b) => {
          if ('url' in b) return `${b.text} → ${b.url}`;
          if ('web_app' in b) return `${b.text} → app ${b.web_app.url}`;
          return `${b.text} → ${b.callback_data}`;
        })
        .join(' | ')}]`,
  );
}

/**
 * The local Bot API: messages go to the console and the dev mailbox (by chat id);
 * every other method is only logged.
 */
export function consoleBotApi(mailbox?: KVNamespace | null): BotApi {
  return async (method, params) => {
    const chatId = params['chat_id'];
    const text = typeof params['text'] === 'string' ? params['text'] : '';
    if (method !== 'sendMessage' && method !== 'editMessageText') {
      console.info(`[clavis telegram] ${method} ${JSON.stringify(params).slice(0, 500)}`);
      return true;
    }
    const full = [text, ...buttonLines(params['reply_markup'])].join('\n');
    console.info(`[clavis telegram] to ${String(chatId)}:\n${full}\n[end telegram]`);
    if (mailbox && (typeof chatId === 'string' || typeof chatId === 'number')) {
      const entry: DevMailboxEntry = {
        kind: 'reminder',
        subject: text.split('\n')[0] ?? '',
        text: full,
        code: null,
        at: Date.now(),
      };
      await mailbox.put(
        DEV_MAILBOX_PREFIX + DEV_TELEGRAM_PREFIX + String(chatId),
        JSON.stringify(entry),
        { expirationTtl: 600 },
      );
    }
    return { message_id: 1 };
  };
}

export function consoleTelegramSender(mailbox?: KVNamespace | null): TelegramSender {
  return senderOf(consoleBotApi(mailbox));
}
