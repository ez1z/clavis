/**
 * Find my match routes and where a visitor's answers come from: the flow's
 * session cookie, else (signed in) the profile.
 */
import type { Lang } from '../../i18n/config.ts';
import { ensureProfile, ownerTag } from '../account.ts';
import { getSignedIn } from '../auth/server.ts';
import { BUILD_ID, getDataVersion, hasSessionCookie, isolateResponseCache } from '../cache.ts';
import type { Db } from '../db/client.ts';
import { readStored, type Draft, type StepSlug } from './answers.ts';
import { draftFor, matchCookieHeader, readMatchCookie } from './cookie.ts';

export function matchUrl(lang: Lang, to: StepSlug | 'results' | 'start-screen'): string {
  return to === 'start-screen' ? `/${lang}/match` : `/${lang}/match/${to}`;
}

/** Who is answering: their owner tag ('' when signed out) and account, if any. */
export interface Visitor {
  owner: string;
  userId: string | null;
}

export async function visitor(request: Request): Promise<Visitor> {
  if (!hasSessionCookie(request)) return { owner: '', userId: null };
  const signedIn = await getSignedIn(request.headers);
  if (!signedIn) return { owner: '', userId: null };
  return { owner: await ownerTag(signedIn.user.id), userId: signedIn.user.id };
}

/**
 * The answers this visitor has: the flow's cookie first (unless another
 * account's), else the signed-in profile's.
 */
export async function savedAnswers(
  request: Request,
  db: Db,
  lang: Lang,
  who: Visitor,
): Promise<Draft | null> {
  const fromCookie = draftFor(readMatchCookie(request), who.owner);
  if (fromCookie) return fromCookie;
  if (!who.userId) return null;
  const profile = await ensureProfile(db, who.userId, lang);
  return readStored(profile.quiz ?? null);
}

/**
 * Where candidates are cached (this isolate's memory), keyed by build and data
 * version so an admin edit shows within about two minutes. Off in `astro dev`, like the page cache.
 */
export async function candidateCache(url: URL): Promise<{ cache?: Cache; cacheKeyBase?: string }> {
  if (import.meta.env.DEV) return {};
  const { env } = await import('cloudflare:workers');
  let version: number;
  try {
    version = await getDataVersion(env.KV);
  } catch (error) {
    console.warn('candidate cache: reading data_version failed', error);
    return {};
  }
  return {
    cache: isolateResponseCache(),
    cacheKeyBase: `${url.origin}/__cache/${BUILD_ID}/v${version}`,
  };
}

/**
 * A signed-in visitor using answers begun signed out makes them theirs: the
 * cookie comes back tagged with their account, so if their session ends
 * without a sign-out, the next account on this browser can't take them.
 */
export function claimCookie(request: Request, who: Visitor, secure: boolean): string | null {
  const cookie = readMatchCookie(request);
  if (!who.owner || !cookie || cookie.owner !== '') return null;
  return matchCookieHeader(cookie.draft, { secure, owner: who.owner });
}
