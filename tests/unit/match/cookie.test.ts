import { describe, expect, it } from 'vitest';
import { ACTIVITIES, type Draft } from '../../../src/lib/match/answers.ts';
import {
  clearMatchCookieHeader,
  draftFor,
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
  it('round-trips a draft and who it belongs to', () => {
    const header = matchCookieHeader(draft, { secure: true, owner: 'owner-a' });
    expect(readMatchCookie(requestWith(header))).toEqual({ draft, owner: 'owner-a' });
    const anonymous = matchCookieHeader(draft, { secure: true, owner: '' });
    expect(readMatchCookie(requestWith(anonymous))).toEqual({ draft, owner: '' });
  });

  it("another account's answers are ignored; nobody's are anyone's", () => {
    expect(draftFor({ draft, owner: 'owner-a' }, 'owner-a')).toEqual(draft);
    expect(draftFor({ draft, owner: 'owner-a' }, 'owner-b')).toBeNull();
    expect(draftFor({ draft, owner: 'owner-a' }, '')).toBeNull();
    expect(draftFor({ draft, owner: '' }, 'owner-b')).toEqual(draft);
    expect(draftFor(null, 'owner-b')).toBeNull();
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
    const secure = matchCookieHeader(draft, { secure: true, owner: '' });
    const local = matchCookieHeader(draft, { secure: false, owner: '' });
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

  it('fits under 4000 bytes even with all 20 replies, 12 countries, 3 subjects and all four tests', () => {
    const full: Draft = {
      version: 2,
      role: 'parent',
      start: 'next_year',
      knowsMajor: false,
      fields: [],
      subjects: ['maths', 'physics', 'computers'],
      work: [],
      activities: Object.fromEntries(ACTIVITIES.map((a) => [a, 'maybe'])),
      countries: ['TR', 'HU', 'RU', 'GB', 'MY', 'CN', 'KR', 'DE', 'FR', 'IT', 'PL', 'CZ'],
      place: 'small',
      languages: ['en', 'ru', 'tr', 'other_after_year'],
      tests: { ielts: 6.5, toefl: 95, duolingo: 120, sat: 1350 },
      englishLevel: null,
      grade5: 4.75,
      preYear: 'if_needed',
      budgetUsd: null,
      budgetMore: true,
      scholarship: 'partial_ok',
      priorities: ['scholarship', 'ministry'],
    };
    const header = matchCookieHeader(full, { secure: true, owner: 'owner-abcdef0123456789' });
    expect(Buffer.byteLength(header, 'utf8')).toBeLessThan(4000);
    expect(readMatchCookie(requestWith(header))?.draft).toEqual(full);
  });
});
