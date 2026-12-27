/**
 * Runs a bot alert after the response is sent (Workers `waitUntil`), so a slow
 * or failing Telegram never slows down or breaks the write that caused it.
 */
import { getTelegramSender, siteUrl } from '../auth/server.ts';
import type { Db } from '../db/client.ts';
import { getDb } from '../server.ts';
import type { TelegramSender } from '../telegram-bot.ts';

export interface AlertDeps {
  db: Db;
  send: TelegramSender;
  siteUrl: string;
}

export function alertAfterResponse(
  locals: App.Locals,
  label: string,
  task: (deps: AlertDeps) => Promise<unknown>,
): void {
  const send = getTelegramSender();
  if (!send) return;
  const work = task({ db: getDb(), send, siteUrl: siteUrl() }).catch((error: unknown) => {
    console.error(`[clavis bot] ${label}: ${String(error)}`);
  });
  locals.cfContext.waitUntil(work);
}
