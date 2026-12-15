/**
 * Without JavaScript the flow keeps its answers in a session cookie between
 * steps (Post/Redirect/Get), never in the URL: they include grades. HttpOnly,
 * SameSite=Lax, gone when the browser closes. With JavaScript the island also
 * keeps them in localStorage (and the profile after sign-in).
 */
import { readStored, type Draft } from './answers.ts';

export const MATCH_COOKIE = 'clavis_match';

const ATTRIBUTES = 'Path=/; SameSite=Lax; HttpOnly';

export function readMatchCookie(request: Request): Draft | null {
  const header = request.headers.get('Cookie') ?? '';
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name !== MATCH_COOKIE) continue;
    try {
      return readStored(JSON.parse(decodeURIComponent(rest.join('='))));
    } catch {
      return null;
    }
  }
  return null;
}

export function matchCookieHeader(draft: Draft, { secure }: { secure: boolean }): string {
  const value = encodeURIComponent(JSON.stringify(draft));
  return `${MATCH_COOKIE}=${value}; ${ATTRIBUTES}${secure ? '; Secure' : ''}`;
}

export function clearMatchCookieHeader(): string {
  return `${MATCH_COOKIE}=; ${ATTRIBUTES}; Max-Age=0`;
}
