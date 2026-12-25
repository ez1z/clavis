import type { APIRoute } from 'astro';
import { isLang } from '../../../i18n/config';
import { handleAi } from '../../../lib/ai/context';
import { ERROR_STATUS } from '../../../lib/ai/request';
import { readLimited } from '../../../lib/body';

export const prerender = false;

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

/** Device answers are about 1 KB; nothing real is near this. */
const MAX_BODY = 20_000;

/**
 * `POST /api/ai/review` with `{ kind, lang, target?, answers? }` from the
 * AiReview island → `{ answer, mode, left }` or `{ error }` (`off`, `limit`, `rate`,
 * `failed`, `invalid`, `auth`, `notFound`, `answers`). JSON only: a cross-site
 * page cannot send it without a CORS preflight, which this endpoint never
 * allows. Never cached. The form version is the page `/[lang]/ai`.
 */
export const POST: APIRoute = async ({ request }) => {
  if (!(request.headers.get('Content-Type') ?? '').includes('application/json')) {
    return json({ error: 'invalid' }, 415);
  }
  let body: unknown;
  try {
    const text = await readLimited(request, MAX_BODY);
    if (text === null) return json({ error: 'invalid' }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: 'invalid' }, 400);
  }
  const lang = (body as { lang?: unknown } | null)?.lang;
  if (!isLang(lang)) return json({ error: 'invalid' }, 400);

  const cookies = new Headers();
  const outcome = await handleAi(request, lang, body, cookies);
  const response = outcome.ok
    ? json({ answer: outcome.answer, mode: outcome.mode, left: outcome.left })
    : json({ error: outcome.error }, ERROR_STATUS[outcome.error]);
  for (const cookie of cookies.getSetCookie()) response.headers.append('Set-Cookie', cookie);
  return response;
};
