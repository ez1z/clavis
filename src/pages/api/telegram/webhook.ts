import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { and, eq } from 'drizzle-orm';
import { TELEGRAM_PROVIDER } from '../../../lib/auth/telegram-plugin';
import { account, user } from '../../../lib/db/schema';
import { getDb } from '../../../lib/server';
import {
  botCaller,
  handleUpdate,
  secretMatches,
  telegramUpdate,
} from '../../../lib/telegram-inbox';

export const prerender = false;

const vars = env as unknown as Record<string, string | undefined>;

/**
 * Telegram's webhook for @myclavisbot (lib/telegram-inbox.ts). Off (404) until
 * both TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET are set; Telegram sends the
 * secret in a header, so nobody else can post here. Always answers 200 to a
 * valid call, so Telegram doesn't resend an update that failed on our side.
 */
export const POST: APIRoute = async ({ request }) => {
  const token = vars['TELEGRAM_BOT_TOKEN'];
  const secret = vars['TELEGRAM_WEBHOOK_SECRET'];
  if (!token || !secret) return new Response(null, { status: 404 });
  if (!secretMatches(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), secret)) {
    return new Response(null, { status: 401 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response(null, { status: 400 });
  }
  const update = telegramUpdate.safeParse(body);
  if (!update.success) return new Response(null, { status: 200 });

  const db = getDb();
  try {
    await handleUpdate(update.data, {
      admins: async () => {
        const rows = await db
          .select({ telegramId: account.accountId })
          .from(account)
          .innerJoin(user, eq(account.userId, user.id))
          .where(and(eq(account.providerId, TELEGRAM_PROVIDER), eq(user.role, 'admin')));
        return rows.map((row) => row.telegramId);
      },
      call: botCaller(token),
      store: env.KV,
      allow: async (chatId) => (await env.REPORT_LIMITER.limit({ key: `bot:${chatId}` })).success,
    });
  } catch (error) {
    console.error('[clavis bot] update failed', error);
  }
  return new Response(null, { status: 200 });
};
