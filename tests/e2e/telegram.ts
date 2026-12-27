/**
 * A stand-in for the Telegram app in e2e tests (Find my match): launch data
 * signed with the made-up bot token in .dev.vars, and a fake
 * `TelegramWebviewProxy` that records the events the page sends.
 */
import { readFileSync } from 'node:fs';
import type { Page, TestInfo } from '@playwright/test';
import { signInitData } from '../../src/lib/auth/telegram.ts';

export function botToken(): string {
  const vars = readFileSync(new URL('../../.dev.vars', import.meta.url), 'utf8');
  const token = /^TELEGRAM_BOT_TOKEN=(.+)$/m.exec(vars)?.[1]?.trim();
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN missing from .dev.vars (copy .dev.vars.example)');
  return token;
}

export function webhookSecret(): string {
  const vars = readFileSync(new URL('../../.dev.vars', import.meta.url), 'utf8');
  const secret = /^TELEGRAM_WEBHOOK_SECRET=(.+)$/m.exec(vars)?.[1]?.trim();
  if (!secret) {
    throw new Error('TELEGRAM_WEBHOOK_SECRET missing from .dev.vars (copy .dev.vars.example)');
  }
  return secret;
}

/** A Telegram id of its own for each test run, so nothing is shared between tests. */
export function telegramId(info: TestInfo): number {
  let hash = 0;
  for (const c of `${info.project.name}/${info.testId}/${info.retry}/${Date.now()}`) {
    hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  }
  return 200_000_000 + (hash % 100_000_000);
}

export const THEMES = {
  light: { bg_color: '#ffffff', text_color: '#000000' },
  dark: { bg_color: '#17212b', text_color: '#f5f5f5' },
};

export async function launchUrl(
  id: number,
  {
    lang = 'ru',
    theme = 'light' as keyof typeof THEMES,
    tamper = false,
    startParam,
  }: {
    lang?: string;
    theme?: keyof typeof THEMES;
    tamper?: boolean;
    startParam?: string;
  } = {},
): Promise<string> {
  let initData = await signInitData(
    {
      user: JSON.stringify({ id, first_name: 'Test', language_code: lang }),
      auth_date: String(Math.floor(Date.now() / 1000)),
      query_id: 'e2e',
      ...(startParam ? { start_param: startParam } : {}),
    },
    botToken(),
  );
  if (tamper) {
    const params = new URLSearchParams(initData);
    params.set('user', JSON.stringify({ id: id + 1, language_code: lang }));
    initData = params.toString();
  }
  const hash = new URLSearchParams({
    tgWebAppData: initData,
    tgWebAppVersion: '8.0',
    tgWebAppPlatform: 'android',
    tgWebAppThemeParams: JSON.stringify(THEMES[theme]),
  });
  return `/tg#${hash.toString()}`;
}

export interface TgEvent {
  type: string;
  data: unknown;
  path: string;
}

/** Pretends to be the Telegram app: records every event the page posts. */
export async function fakeTelegram(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { TelegramWebviewProxy: unknown }).TelegramWebviewProxy = {
      postEvent(type: string, data: string) {
        const log = JSON.parse(sessionStorage.getItem('e2e_tg_events') ?? '[]') as unknown[];
        log.push({
          type,
          data: data ? (JSON.parse(data) as unknown) : null,
          path: location.pathname,
        });
        sessionStorage.setItem('e2e_tg_events', JSON.stringify(log));
      },
    };
  });
}

export async function events(page: Page, path?: string): Promise<TgEvent[]> {
  const all = await page.evaluate(
    () => JSON.parse(sessionStorage.getItem('e2e_tg_events') ?? '[]') as TgEvent[],
  );
  return path ? all.filter((e) => e.path === path) : all;
}

/** Telegram sending an event to the page. */
export async function fromTelegram(page: Page, type: string, data?: unknown) {
  await page.evaluate(
    ([t, d]) => {
      (
        window as unknown as {
          Telegram: { WebView: { receiveEvent(t: string, d: unknown): void } };
        }
      ).Telegram.WebView.receiveEvent(t as string, d);
    },
    [type, data] as const,
  );
}
