/**
 * Find my match routes and where a visitor's answers come from: the flow's
 * session cookie, else (signed in) the profile.
 */
import type { Lang } from '../../i18n/config.ts';
import { ensureProfile } from '../account.ts';
import { getSignedIn } from '../auth/server.ts';
import { hasSessionCookie } from '../cache.ts';
import type { Db } from '../db/client.ts';
import { readStored, type Draft, type StepSlug } from './answers.ts';
import { readMatchCookie } from './cookie.ts';

export function matchUrl(lang: Lang, to: StepSlug | 'results' | 'start-screen'): string {
  return to === 'start-screen' ? `/${lang}/match` : `/${lang}/match/${to}`;
}

/** The answers this visitor has: the flow's cookie first, else the signed-in profile's. */
export async function savedAnswers(request: Request, db: Db, lang: Lang): Promise<Draft | null> {
  const fromCookie = readMatchCookie(request);
  if (fromCookie) return fromCookie;
  if (!hasSessionCookie(request)) return null;
  const signedIn = await getSignedIn(request.headers);
  if (!signedIn) return null;
  const profile = await ensureProfile(db, signedIn.user.id, lang);
  return readStored(profile.quiz ?? null);
}
