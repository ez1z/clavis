import { describe, expect, test } from 'vitest';
import { getTranslations } from '../../src/i18n/index.ts';
import { listText, tuitionText } from '../../src/lib/view.ts';
import {
  formatDate,
  formatMoney,
  isCurrencyCode,
  overTuitionCap,
  tuitionToUsd,
  formatMonth,
  formatNumber,
  formatTmt,
  formatUsd,
  languageName,
  nextIntake,
  usdToTmt,
} from '../../src/lib/format.ts';

describe('money', () => {
  test('USD in whole dollars, per page language', () => {
    expect(formatUsd('en', 12500)).toBe('$12,500');
    expect(formatUsd('ru', 12500).replace(/\s/g, ' ')).toMatch(/^12 500 \$$/);
  });

  test('TMT only with a valid rate', () => {
    const rate = { rate: 19.5, date: '2026-11-01' };
    expect(usdToTmt(1000, rate)).toBe(19500);
    expect(usdToTmt(1000, null)).toBeNull();
    expect(usdToTmt(1000, { rate: 0, date: '2026-11-01' })).toBeNull();
    expect(usdToTmt(1000, { rate: Number.NaN, date: '2026-11-01' })).toBeNull();
    expect(formatTmt('en', 19500)).toContain('19,500');
  });
});

describe('tuition in its official currency', () => {
  const t = getTranslations('en');
  const rate = { rate: 3.5, date: '2026-11-29' };

  test('any currency, whole units', () => {
    expect(formatMoney('en', 45000, 'MYR')).toMatch(/^MYR\s45,000$/);
    expect(formatMoney('tk', 45000, 'MYR')).toBe(
      `45${String.fromCharCode(0xa0)}000${String.fromCharCode(0xa0)}MYR`,
    );
    expect(isCurrencyCode('MYR')).toBe(true);
    expect(isCurrencyCode('myr')).toBe(false);
    expect(isCurrencyCode('RM')).toBe(false);
  });

  test('converts to USD only with a rate; USD stays as it is', () => {
    expect(tuitionToUsd(45000, 'MYR', 4.5)).toBe(10000);
    expect(tuitionToUsd(9000, 'USD', null)).toBe(9000);
    expect(tuitionToUsd(45000, 'MYR', null)).toBeNull();
    expect(tuitionToUsd(45000, 'MYR', 0)).toBeNull();
  });

  test('flags more than $12,000 a year, not exactly $12,000', () => {
    expect(overTuitionCap(12001)).toBe(true);
    expect(overTuitionCap(12000)).toBe(false);
    expect(overTuitionCap(null)).toBe(false);
  });

  test('official amount first, then USD and TMT', () => {
    expect(
      tuitionText(
        t,
        'en',
        { tuitionPerYearUsd: 10000, tuitionAmount: 45000, tuitionCurrency: 'MYR' },
        rate,
      ),
    ).toEqual({
      main: expect.stringMatching(/^MYR\s45,000$/),
      note: expect.stringMatching(/^about \$10,000 · about TMT\s35,000$/),
      overCap: false,
    });
    expect(tuitionText(t, 'en', { tuitionPerYearUsd: 13000 }, rate)).toEqual({
      main: '$13,000',
      note: expect.stringMatching(/^about TMT\s45,500$/),
      overCap: true,
    });
    // Official currency USD reads like a USD-only amount.
    expect(
      tuitionText(
        t,
        'en',
        { tuitionPerYearUsd: 9000, tuitionAmount: 9000, tuitionCurrency: 'USD' },
        null,
      ),
    ).toEqual({ main: '$9,000', note: null, overCap: false });
    expect(tuitionText(t, 'en', { tuitionPerYearUsd: null }, rate)).toBeNull();
  });
});

describe('dates', () => {
  test('a calendar date never shifts a day, whatever the time zone', () => {
    expect(formatDate('en', '2026-12-01')).toBe('Dec 1, 2026');
    expect(formatDate('en', '2026-01-31')).toBe('Jan 31, 2026');
  });

  test("next intake: the next month still ahead, else next year's first", () => {
    expect(nextIntake([9, 2], '2026-11-28')).toBe(2);
    expect(nextIntake([9, 2], '2026-05-10')).toBe(9);
    expect(nextIntake([9], '2026-09-15')).toBe(9);
    expect(nextIntake([], '2026-05-10')).toBeNull();
    expect(nextIntake([0, 13, 2.5], '2026-05-10')).toBeNull();
  });
});

describe('languageName', () => {
  test('names a teaching language in the page language, else shows the code', () => {
    expect(languageName('en', 'tr')).toBe('Turkish');
    expect(languageName('ru', 'en')).toBe('английский');
    expect(languageName('en', '!!')).toBe('!!');
  });
});

describe('Turkmen without Intl locale data (the Workers runtime has none)', () => {
  test('formats dates, months, numbers, money, languages and lists itself', () => {
    const nbsp = String.fromCharCode(0xa0);
    expect(formatDate('tk', '2027-01-27')).toBe('27 ýanwar 2027');
    expect(formatMonth('tk', 9)).toBe('Sentýabr');
    expect(formatNumber('tk', 3.5)).toBe('3,5');
    expect(formatNumber('tk', 12000)).toBe(`12${nbsp}000`);
    expect(formatUsd('tk', 6000)).toBe(`6${nbsp}000${nbsp}US$`);
    expect(formatTmt('tk', 21000)).toBe(`21${nbsp}000${nbsp}TMT`);
    expect(languageName('tk', 'en')).toBe('iňlis dili');
    expect(languageName('tk', 'tr')).toBe('türk dili');
    expect(listText('tk', ['a', 'b', 'c'])).toBe('a, b we c');
  });
});
