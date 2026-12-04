/**
 * Numbers, money and dates for the page language, through Intl.
 * Costs show the official currency when it isn't USD, then USD and TMT, using
 * the rates and their dates from `currency_rates` and `settings`.
 */
import type { Lang } from '../i18n/config.ts';
import { tkCurrency, tkDate, tkLanguage, tkMonth, tkNumber } from './tk-intl.ts';

export interface UsdTmtRate {
  /** TMT for 1 USD. */
  rate: number;
  /** `YYYY-MM-DD` the rate was set for. */
  date: string;
}

export function formatNumber(lang: Lang, value: number): string {
  if (lang === 'tk') return tkNumber(value);
  return new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(value);
}

export function formatUsd(lang: Lang, usd: number): string {
  return formatMoney(lang, usd, 'USD');
}

/** A whole amount in any ISO 4217 currency, e.g. "MYR 45,000"; the code alone if Intl can't. */
export function formatMoney(lang: Lang, amount: number, currency: string): string {
  if (lang === 'tk') return tkCurrency(amount, currency);
  try {
    return new Intl.NumberFormat(lang, {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${formatNumber(lang, Math.round(amount))} ${currency}`;
  }
}

/**
 * Yearly tuition above this many US dollars gets a flag: the yearly tuition cap
 * students from Turkmenistan face. Such programs are still listed (some students
 * can pay more, or have a scholarship); the flag only says so.
 */
export const TUITION_CAP_USD = 12_000;

export function overTuitionCap(usd: number | null | undefined): boolean {
  return typeof usd === 'number' && usd > TUITION_CAP_USD;
}

/** An ISO 4217 code: three capital letters. */
export function isCurrencyCode(value: string): boolean {
  return /^[A-Z]{3}$/.test(value);
}

/**
 * USD for an official tuition amount: the same number for USD, else the amount
 * divided by units per dollar, in whole dollars. Null without a valid rate.
 */
export function tuitionToUsd(
  amount: number,
  currency: string,
  perUsd: number | null | undefined,
): number | null {
  if (currency === 'USD') return Math.round(amount);
  if (typeof perUsd !== 'number' || !Number.isFinite(perUsd) || perUsd <= 0) return null;
  return Math.round(amount / perUsd);
}

/** TMT for a USD amount, rounded to whole manat. Null without a valid rate. */
export function usdToTmt(usd: number, rate: UsdTmtRate | null): number | null {
  if (!rate || !Number.isFinite(rate.rate) || rate.rate <= 0) return null;
  return Math.round(usd * rate.rate);
}

export function formatTmt(lang: Lang, tmt: number): string {
  return formatMoney(lang, tmt, 'TMT');
}

/** `YYYY-MM-DD` as a date in the page language, e.g. "20 dek 2026". */
export function formatDate(lang: Lang, iso: string): string {
  if (lang === 'tk') return tkDate(iso);
  // Noon UTC keeps the calendar day the same in every time zone.
  return new Intl.DateTimeFormat(lang, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${iso}T12:00:00Z`));
}

/** Month name (1–12) in the page language, for intakes. */
export function formatMonth(lang: Lang, month: number): string {
  if (lang === 'tk') return tkMonth(month);
  return new Intl.DateTimeFormat(lang, { month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2000, month - 1, 15)),
  );
}

/** A teaching language code ("en") as a name in the page language ("iňlis dili"). */
export function languageName(lang: Lang, code: string): string {
  if (lang === 'tk') {
    const name = tkLanguage(code);
    if (name) return name;
  }
  try {
    return new Intl.DisplayNames(lang, { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The next intake month after `today`: the soonest month still ahead this year, else next year's first. */
export function nextIntake(intakes: readonly number[], today: string): number | null {
  const valid = [...new Set(intakes)].filter((m) => Number.isInteger(m) && m >= 1 && m <= 12);
  if (valid.length === 0) return null;
  valid.sort((a, b) => a - b);
  const month = Number(today.slice(5, 7));
  return valid.find((m) => m > month) ?? valid[0] ?? null;
}
