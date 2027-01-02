/**
 * Worker-only glue for AI review requests (the endpoint and the no-JS page):
 * the per-IP limit, the signed-in account, the answers the server holds, and
 * the data version. The steps themselves are in `request.ts`.
 */
import { env } from 'cloudflare:workers';
import { ownerTag } from '../account.ts';
import { getSignedIn } from '../auth/server.ts';
import { getDataVersion, hasSessionCookie } from '../cache.ts';
import { candidateCache, savedAnswers } from '../match/flow.ts';
import { limitKeyForIp } from '../ip.ts';
import { clientIp, getDb, today } from '../server.ts';
import { aiEnabled } from './gemini.ts';
import type { Lang } from '../../i18n/config.ts';
import { ERROR_STATUS, runAiRequest, type AiContext, type AiOutcome } from './request.ts';

export { ERROR_STATUS };

/**
 * Runs one request for the visitor behind `request`. `cookies` collects any
 * refreshed session cookie, for the caller to pass on. The per-IP rate limit
 * comes first, before any D1 work.
 */
export async function handleAi(
  request: Request,
  lang: Lang,
  input: unknown,
  cookies: Headers,
): Promise<AiOutcome> {
  if (!aiEnabled(env as unknown as Parameters<typeof aiEnabled>[0])) {
    return { ok: false, error: 'off' };
  }
  // AI is for signed-in students only: a visitor is turned away before the rate limit.
  if (!hasSessionCookie(request)) return { ok: false, error: 'auth' };
  const ip = limitKeyForIp(clientIp(request));
  const limit = await env.AI_LIMITER.limit({ key: `ai:${ip}` });
  if (!limit.success) return { ok: false, error: 'rate' };

  const db = getDb();
  const url = new URL(request.url);
  const signedIn = await getSignedIn(request.headers, cookies);
  const who = {
    owner: signedIn ? await ownerTag(signedIn.user.id) : '',
    userId: signedIn?.user.id ?? null,
  };
  let dataVersion = -1;
  try {
    dataVersion = await getDataVersion(env.KV);
  } catch (error) {
    console.warn('ai context: reading data_version failed', error);
  }
  const ctx: AiContext = {
    env: env as unknown as AiContext['env'],
    db,
    today: today(),
    dataVersion,
    ip,
    userId: signedIn?.user.id ?? null,
    serverAnswers: () => savedAnswers(request, db, lang, who),
    candidateOpts: await candidateCache(url),
  };
  return runAiRequest(ctx, input);
}
