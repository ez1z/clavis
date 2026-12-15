import { describe, expect, it } from 'vitest';
import type { Draft } from '../../../src/lib/match/answers.ts';
import {
  clearMatchCookieHeader,
  MATCH_COOKIE,
  matchCookieHeader,
  readMatchCookie,
} from '../../../src/lib/match/cookie.ts';

const draft: Draft = {
  version: 2,
  role: 'parent',
  start: 'next_year',
  knowsMajor: true,
  fields: ['law'],
  subjects: [],
  work: [],
  tests: { ielts: 6.5 },
  englishLevel: null,
  grade5: 4.6,
  countries: ['TR', 'HU'],
};

/** The request a browser sends back after a Set-Cookie header. */
const requestWith = (setCookie: string, other = 'theme=dark') =>
  new Request('https://clavis.test/en/match/place', {
    headers: { Cookie: `${other}; ${setCookie.split(';')[0]}` },
  });

describe('match cookie', () => {
  it('round-trips a draft', () => {
    expect(readMatchCookie(requestWith(matchCookieHeader(draft, { secure: true })))).toEqual(draft);
  });

  it('bad cookie reads as null', () => {
    expect(readMatchCookie(new Request('https://clavis.test/'))).toBeNull();
    for (const value of [
      'not-json',
      encodeURIComponent('{"version":2,"role":"teacher"}'),
      '%E0%A4%A',
    ]) {
      expect(readMatchCookie(requestWith(`${MATCH_COOKIE}=${value}`))).toBeNull();
    }
  });

  it('Secure only when asked; session-only, HttpOnly, whole site', () => {
    const secure = matchCookieHeader(draft, { secure: true });
    const local = matchCookieHeader(draft, { secure: false });
    expect(secure).toContain('; Secure');
    expect(local).not.toContain('Secure');
    for (const header of [secure, local]) {
      expect(header).toMatch(/^clavis_match=/);
      expect(header).toContain('Path=/');
      expect(header).toContain('HttpOnly');
      expect(header).toContain('SameSite=Lax');
      expect(header).not.toMatch(/Max-Age|Expires/);
    }
    expect(clearMatchCookieHeader()).toMatch(/^clavis_match=; .*Max-Age=0/);
  });
});
