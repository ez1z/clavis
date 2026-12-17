/**
 * `/api/telegram/webhook`: where Telegram delivers @myclavisbot's updates
 * (set by `pnpm bot:setup`). What the bot does with them: lib/bot/handlers.ts.
 *
 * - Only Telegram knows TELEGRAM_WEBHOOK_SECRET; it sends it in
 *   `X-Telegram-Bot-Api-Secret-Token`. Anything else gets 401, and the whole
 *   route answers 404 until the secret is set.
 * - Bodies are size-limited and checked with Zod; bad updates are dropped.
 * - Each Telegram user gets the WRITE_LIMITER budget, so a flood of taps
 *   can't flood the database. Plain messages forwarded to the Clavis team
 *   (lib/bot/inbox.ts) also count against REPORT_LIMITER.
 * - Always 200 for a real update, even when handling fails: Telegram would
 *   otherwise send the same update again and again. Failures go to the log.
 */
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import {
  getBotApi,
  telegramBotUsername,
  siteUrl,
  telegramWebhookSecret,
} from '../../../lib/auth/server';
import { readLimited } from '../../../lib/body';
import { handleUpdate } from '../../../lib/bot/handlers';
import { telegramAdmins } from '../../../lib/bot/inbox';
import { sameSecret } from '../../../lib/bot/secret';
import { updateSchema, type Update } from '../../../lib/bot/updates';
import { getDb, today } from '../../../lib/server';

export const prerender = false;

/** Telegram's updates are small; 64 KB is far above any the bot reads. */
const MAX_BODY = 64 * 1024;

const ok = () => new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });

function senderOf(update: Update): number | null {
  return (
    update.message?.from?.id ??
    update.callback_query?.from.id ??
    update.inline_query?.from.id ??
    null
  );
}

export const POST: APIRoute = async ({ request }) => {
  const secret = telegramWebhookSecret();
  if (!secret) return new Response(null, { status: 404 });
  if (!sameSecret(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), secret)) {
    return new Response(null, { status: 401 });
  }
  const api = getBotApi();
  if (!api) return ok();

  const raw = await readLimited(request, MAX_BODY);
  if (raw === null) return new Response(null, { status: 413 });
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return ok();
  }
  const update = updateSchema.safeParse(parsed);
  if (!update.success) return ok();

  const from = senderOf(update.data);
  if (from !== null) {
    const limit = await env.WRITE_LIMITER.limit({ key: `bot:${from}` });
    if (!limit.success) return ok();
  }

  const db = getDb();
  try {
    await handleUpdate(
      {
        db,
        api,
        kv: env.KV,
        siteUrl: siteUrl(),
        botUsername: telegramBotUsername(),
        today: today(),
        // Plain messages go to the admins; REPORT_LIMITER keeps one sender from flooding them.
        inbox: {
          admins: () => telegramAdmins(db),
          allow: async (chatId) =>
            (await env.REPORT_LIMITER.limit({ key: `bot-inbox:${chatId}` })).success,
        },
      },
      update.data,
    );
  } catch (error) {
    console.error(`[clavis bot] update ${update.data.update_id}: ${String(error)}`);
  }
  return ok();
};
