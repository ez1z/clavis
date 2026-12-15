/**
 * Browser helpers shared by the islands: the Find my match answers in
 * localStorage, who they belong to, and copying them to the profile after
 * sign-in. No Zod here (it would weigh down every page): answers are checked
 * by shape only; the server validates whatever it receives.
 */
import { draftFromDevice, type Draft } from '../lib/match/draft';

export const QUIZ_KEY = 'clavis.quiz';
/**
 * Whose answers these are: '' for none (answered signed out), else the
 * account's opaque `owner` from /api/me. Another account never imports them.
 */
export const OWNER_KEY = 'clavis.quiz.owner';

/** localStorage can be missing or blocked (private mode, Telegram webviews). */
export function readAnswers(): Draft | null {
  try {
    const raw = window.localStorage.getItem(QUIZ_KEY);
    return raw ? draftFromDevice(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function readOwner(): string {
  try {
    return window.localStorage.getItem(OWNER_KEY) ?? '';
  } catch {
    return '';
  }
}

export function writeAnswers(draft: Draft, owner: string): void {
  try {
    window.localStorage.setItem(QUIZ_KEY, JSON.stringify(draft));
    if (owner) window.localStorage.setItem(OWNER_KEY, owner);
    else window.localStorage.removeItem(OWNER_KEY);
  } catch {
    // Not stored; the answers still work for this visit.
  }
}

/** On sign-out and account deletion: nothing stays for the next person on this device. */
export function forgetAnswers(): void {
  try {
    window.localStorage.removeItem(QUIZ_KEY);
    window.localStorage.removeItem(OWNER_KEY);
  } catch {
    // Nothing stored.
  }
}

export interface Me {
  signedIn: boolean;
  owner?: string;
  quiz?: unknown;
}

export async function fetchMe(lang: string): Promise<Me | null> {
  try {
    const response = await fetch(`/api/me?lang=${encodeURIComponent(lang)}`);
    return response.ok ? ((await response.json()) as Me) : null;
  } catch {
    return null;
  }
}

/** The answers this visitor may use: stored ones that are theirs (or nobody's). */
export function answersFor(me: Me | null): Draft | null {
  const draft = readAnswers();
  const owner = readOwner();
  if (!draft) return null;
  if (!owner) return draft;
  return me?.signedIn && me.owner === owner ? draft : null;
}

export async function saveToProfile(draft: Draft, lang: string): Promise<boolean> {
  try {
    const response = await fetch('/api/me', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quiz: draft, lang }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** After sign-in: the answers on this device (if nobody else's) become the profile's. */
export async function copyAnswersToProfile(lang: string): Promise<void> {
  if (!readAnswers()) return;
  const me = await fetchMe(lang);
  if (!me?.signedIn || !me.owner) return;
  const draft = answersFor(me);
  if (!draft) return;
  if (await saveToProfile(draft, lang)) writeAnswers(draft, me.owner);
}
