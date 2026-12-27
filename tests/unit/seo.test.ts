import { describe, expect, test } from 'vitest';
import { getTranslations } from '../../src/i18n';
import {
  breadcrumbLd,
  clip,
  DESCRIPTION_MAX,
  httpUrl,
  isoDuration,
  jsonLdText,
  programDescription,
  programLd,
  scholarshipLd,
  universityDescription,
  universityLd,
  type ProgramLdFacts,
} from '../../src/lib/seo';

const t = getTranslations('en');

const program: ProgramLdFacts = {
  url: 'https://clavis.example/en/programs/p',
  name: 'Medicine',
  level: 'bachelor',
  languageOfStudy: 'en',
  durationYears: 6,
  tuitionAmount: 30000,
  tuitionCurrency: 'MYR',
  tuitionPerYearUsd: 6400,
  applicationDeadline: '2027-01-31',
  sourceUrl: 'https://uni.example/medicine',
  lastChecked: '2026-12-01',
  provider: {
    type: 'university',
    name: 'Uni',
    url: 'https://clavis.example/en/universities/u',
    city: 'Kuala Lumpur',
    countryCode: 'MY',
  },
};

describe('jsonLdText', () => {
  test('no record text can close the script tag, and the JSON is unchanged', () => {
    const data = { name: '</script><script>alert(1)</script> & <!--', line: '\u2028' };
    const out = jsonLdText(data);
    expect(out).not.toMatch(/[<>&\u2028]/);
    expect(JSON.parse(out)).toEqual(data);
  });
});

describe('structured data', () => {
  test('only http(s) addresses are kept', () => {
    expect(httpUrl('https://uni.example/a')).toBe('https://uni.example/a');
    expect(httpUrl('javascript:alert(1)')).toBeUndefined();
    expect(httpUrl('not a url')).toBeUndefined();
    expect(httpUrl(null)).toBeUndefined();
  });

  test('durations are ISO 8601', () => {
    expect(isoDuration(4)).toBe('P4Y');
    expect(isoDuration(1.5)).toBe('P18M');
    expect(isoDuration(0)).toBeUndefined();
  });

  test('a program uses its official currency, then USD, and no price when unknown', () => {
    const official = programLd(program);
    expect(official['@type']).toBe('EducationalOccupationalProgram');
    expect(official['timeToComplete']).toBe('P6Y');
    expect(JSON.stringify(official['offers'])).toContain('"priceCurrency":"MYR"');
    const usd = programLd({ ...program, tuitionAmount: null, tuitionCurrency: null });
    expect(JSON.stringify(usd['offers'])).toContain('"priceCurrency":"USD"');
    const unknown = programLd({
      ...program,
      tuitionAmount: null,
      tuitionCurrency: null,
      tuitionPerYearUsd: null,
      applicationDeadline: null,
    });
    expect(unknown).not.toHaveProperty('offers');
    expect(unknown).not.toHaveProperty('applicationDeadline');
  });

  test('missing facts are left out, not written as null', () => {
    const u = universityLd({
      url: 'https://clavis.example/en/universities/u',
      name: 'Uni',
      city: 'Budapest',
      countryCode: 'HU',
      website: null,
      sourceUrl: null,
    });
    expect(u).not.toHaveProperty('sameAs');
    expect(u).not.toHaveProperty('subjectOf');
    expect(JSON.stringify(u)).not.toContain('null');
    const s = scholarshipLd({
      url: 'https://clavis.example/en/scholarships/s',
      name: 'Grant',
      provider: '',
      sourceUrl: 'https://grant.example',
      lastChecked: 'soon',
    });
    expect(s).not.toHaveProperty('funder');
    expect(s).not.toHaveProperty('dateModified');
  });

  test('a breadcrumb lists every step with absolute addresses', () => {
    const ld = breadcrumbLd('https://clavis.example', [{ href: '/en', label: 'Clavis' }], {
      href: '/en/universities/u',
      label: 'Uni',
    });
    expect(ld['itemListElement']).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Clavis', item: 'https://clavis.example/en' },
      {
        '@type': 'ListItem',
        position: 2,
        name: 'Uni',
        item: 'https://clavis.example/en/universities/u',
      },
    ]);
  });
});

describe('meta descriptions', () => {
  test('are cut at a word, within the limit', () => {
    const long = 'word '.repeat(80);
    const out = clip(long);
    expect(out.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(out.endsWith('…')).toBe(true);
    expect(clip('short')).toBe('short');
  });

  test('say an unknown cost plainly', () => {
    const uni = universityDescription(t, {
      name: 'Uni',
      place: 'Budapest, Hungary',
      ministryStatus: 'approved',
      cost: null,
    });
    expect(uni).toContain('Cost not confirmed');
    expect(uni).not.toContain('Cost per year: Cost');
    const p = programDescription(t, 'en', {
      name: 'Medicine',
      provider: 'Uni',
      place: 'Budapest, Hungary',
      level: 'bachelor',
      durationYears: 6,
      languageOfStudy: 'en',
      tuition: '$9,000 / year',
    });
    expect(p).toContain('Tuition: $9,000 / year');
    expect(p).not.toContain('undefined');
  });
});
