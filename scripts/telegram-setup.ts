/**
 * `pnpm bot:setup`: sets @myclavisbot up through the Bot API (webhook, command
 * menu, descriptions, menu button). The calls themselves: src/lib/bot/setup.ts.
 *
 *   pnpm bot:setup --dry-run                         print the calls, send nothing
 *   TELEGRAM_BOT_TOKEN=… TELEGRAM_WEBHOOK_SECRET=… SITE_URL=https://… pnpm bot:setup
 *
 * Talks to the REAL bot: run it only when Eziz says so. The token and secret
 * come from the environment, never from the repo; the same secret must be set
 * on the Worker: `wrangler secret put TELEGRAM_WEBHOOK_SECRET --env production`.
 */
import { MANUAL_STEPS, setupCalls } from '../src/lib/bot/setup.ts';

const dryRun = process.argv.includes('--dry-run');
const token = process.env['TELEGRAM_BOT_TOKEN'] ?? '';
const secret =
  process.env['TELEGRAM_WEBHOOK_SECRET'] ?? (dryRun ? 'dry-run-secret-0123456789' : '');
const site = process.env['SITE_URL'] ?? (dryRun ? 'https://clavis.example' : '');

if (!dryRun && (!token || !secret || !site)) {
  console.error('Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and SITE_URL (or use --dry-run).');
  process.exit(1);
}

let calls;
try {
  calls = setupCalls(site, secret);
} catch (error) {
  console.error(String(error instanceof Error ? error.message : error));
  process.exit(1);
}

/** One Bot API call. The token is in the URL, so errors never print the URL. */
async function call(method: string, params: Record<string, unknown>): Promise<unknown> {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const body = (await response.json().catch(() => null)) as {
    ok?: boolean;
    result?: unknown;
    description?: string;
  } | null;
  if (!response.ok || !body?.ok) {
    throw new Error(
      `${method} failed (${response.status}): ${body?.description ?? 'no description'}`,
    );
  }
  return body.result;
}

if (dryRun) {
  for (const [method, params] of calls) {
    const shown = { ...params, ...(params['secret_token'] ? { secret_token: '••••' } : {}) };
    console.log(`${method} ${JSON.stringify(shown, null, 2)}\n`);
  }
} else {
  const me = (await call('getMe', {})) as { username?: string };
  console.log(`Bot: @${me.username ?? '?'}`);
  for (const [method, params] of calls) {
    await call(method, params);
    const lang = typeof params['language_code'] === 'string' ? ` (${params['language_code']})` : '';
    console.log(`✓ ${method}${lang}`);
  }
}

console.log('\nStill to do by hand in BotFather (no Bot API method for these):');
for (const step of MANUAL_STEPS) console.log(`- ${step}`);
