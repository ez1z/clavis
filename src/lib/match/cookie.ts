/**
 * Without JavaScript the flow keeps its answers in a session cookie between
 * steps (Post/Redirect/Get), never in the URL: they include grades. HttpOnly,
 * SameSite=Lax, gone when the browser closes. The cookie also says whose
 * answers they are ('' for nobody signed in; else the account's owner tag,
 * lib/account.ts), so another account signing in on this browser never sees
 * or saves them. With JavaScript the island also keeps them on the device.
 */
import { readStored, type Draft } from './answers.ts';

export const MATCH_COOKIE = 'clavis_match';

const ATTRIBUTES = 'Path=/; SameSite=Lax; HttpOnly';

export interface MatchCookie {
  draft: Draft;
  /** '' = answered signed out (anyone who signs in here may take them). */
  owner: string;
}

export function readMatchCookie(request: Request): MatchCookie | null {
  const header = request.headers.get('Cookie') ?? '';
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name !== MATCH_COOKIE) continue;
    try {
      const value = JSON.parse(decodeURIComponent(rest.join('='))) as { d?: unknown; o?: unknown };
      const draft = readStored(value?.d);
      return draft ? { draft, owner: typeof value.o === 'string' ? value.o : '' } : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** The cookie's answers if they are this visitor's (`owner`: '' when signed out). */
export function draftFor(cookie: MatchCookie | null, owner: string): Draft | null {
  if (!cookie) return null;
  return cookie.owner === '' || cookie.owner === owner ? cookie.draft : null;
}

export function matchCookieHeader(
  draft: Draft,
  { secure, owner }: { secure: boolean; owner: string },
): string {
  const value = encodeURIComponent(JSON.stringify({ d: draft, o: owner }));
  return `${MATCH_COOKIE}=${value}; ${ATTRIBUTES}${secure ? '; Secure' : ''}`;
}

export function clearMatchCookieHeader(): string {
  return `${MATCH_COOKIE}=; ${ATTRIBUTES}; Max-Age=0`;
}
