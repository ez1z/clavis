/**
 * Small text helpers shared by components and pages. They only combine
 * translations with formatting; no data access.
 */
import type { Lang, MessageKey, Translate } from '../i18n';
import type { Field, MinistryStatus, ProgramLevel, TriState } from './db/values.ts';
import {
  formatDate,
  formatMoney,
  formatNumber,
  formatTmt,
  formatUsd,
  languageName,
  overTuitionCap,
  usdToTmt,
  type UsdTmtRate,
} from './format.ts';
import type { ReasonCode, Warning } from './match/score.ts';
import { tkList } from './tk-intl.ts';

export function levelLabel(t: Translate, level: ProgramLevel): string {
  return t(`level.${level}` as MessageKey);
}

export function fieldLabel(t: Translate, field: Field): string {
  return t(`field.${field}` as MessageKey);
}

export function ministryLabel(t: Translate, status: MinistryStatus): string {
  return t(`ministry.${status}` as MessageKey);
}

export function yearsText(t: Translate, years: number): string {
  return t('common.years', { n: years });
}

export interface DeadlineFacts {
  deadline: string | null;
  rolling?: boolean;
  daysLeft?: number | null;
  open?: boolean;
}

/** "20 Dec 2026 · in 19 days", "Closed", "Rolling: apply any time", "Deadline not confirmed". */
export function deadlineText(t: Translate, lang: Lang, d: DeadlineFacts): string {
  if (d.rolling) return t('deadline.rolling');
  if (d.deadline === null) return t('deadline.notConfirmed');
  const date = formatDate(lang, d.deadline);
  if (d.open === false || (d.daysLeft ?? 0) < 0) return `${date} · ${t('deadline.closed')}`;
  if (d.daysLeft === 0) return `${date} · ${t('deadline.today')}`;
  if (d.daysLeft !== null && d.daysLeft !== undefined) {
    return `${date} · ${t('deadline.inDays', { n: d.daysLeft })}`;
  }
  return date;
}

export interface MoneyText {
  usd: string;
  /** "about 21 000 TMT", or null without a rate. */
  tmt: string | null;
}

export function moneyText(
  t: Translate,
  lang: Lang,
  usd: number,
  rate: UsdTmtRate | null,
): MoneyText {
  const tmt = usdToTmt(usd, rate);
  return {
    usd: formatUsd(lang, usd),
    tmt: tmt === null ? null : t('money.tmt', { amount: formatTmt(lang, tmt) }),
  };
}

/** The tuition columns of a program row. */
export interface TuitionFacts {
  tuitionPerYearUsd: number | null;
  tuitionAmount?: number | null;
  tuitionCurrency?: string | null;
}

export interface TuitionText {
  /** The official amount: in its own currency, else USD. */
  main: string;
  /** "about $9,574 · about 33,605 TMT" (or just TMT when main is USD); null when there is nothing to add. */
  note: string | null;
  /** Over the $12,000 a year cap (by the USD amount). */
  overCap: boolean;
}

/** Tuition in the official currency, then USD and TMT. Null = "Cost not confirmed". */
export function tuitionText(
  t: Translate,
  lang: Lang,
  p: TuitionFacts,
  rate: UsdTmtRate | null,
): TuitionText | null {
  const usd = p.tuitionPerYearUsd;
  const overCap = overTuitionCap(usd);
  const local =
    p.tuitionAmount !== null &&
    p.tuitionAmount !== undefined &&
    p.tuitionCurrency &&
    p.tuitionCurrency !== 'USD'
      ? { amount: p.tuitionAmount, currency: p.tuitionCurrency }
      : null;
  if (local) {
    const notes: string[] = [];
    if (usd !== null) {
      notes.push(t('money.about', { amount: formatUsd(lang, usd) }));
      const tmt = usdToTmt(usd, rate);
      if (tmt !== null) notes.push(t('money.tmt', { amount: formatTmt(lang, tmt) }));
    }
    return {
      main: formatMoney(lang, local.amount, local.currency),
      note: notes.length > 0 ? notes.join(' · ') : null,
      overCap,
    };
  }
  if (usd === null) return null;
  const money = moneyText(t, lang, usd, rate);
  return { main: money.usd, note: money.tmt, overCap };
}

/** "MYR at 4.7 per US dollar, rate of 1 Dec 2026." for a program's official currency. */
export function currencyRateNote(
  t: Translate,
  lang: Lang,
  rate: { code: string; perUsd: number; rateDate: string } | null,
): string | null {
  if (!rate) return null;
  return t('money.currencyRateNote', {
    currency: rate.code,
    rate: formatNumber(lang, rate.perUsd),
    date: formatDate(lang, rate.rateDate),
  });
}

export function rateNote(t: Translate, lang: Lang, rate: UsdTmtRate | null): string | null {
  if (!rate) return null;
  return t('money.rateNote', {
    rate: formatNumber(lang, rate.rate),
    date: formatDate(lang, rate.date),
  });
}

export function triStateKey(prefix: 'scholarship.preYear' | 'scholarship.turkmen', v: TriState) {
  return `${prefix}.${v}` as MessageKey;
}

/** Joins a list the way the language does: "a, b and c". */
export function listText(lang: Lang, items: string[]): string {
  if (lang === 'tk') return tkList(items);
  return new Intl.ListFormat(lang, { style: 'long', type: 'conjunction' }).format(items);
}

/** Where a living-cost figure comes from: the university's own, or a city estimate. */
export function livingCostDetail(
  t: Translate,
  lang: Lang,
  living: {
    kind: 'university' | 'city';
    min: number;
    max: number | null;
    currency: string;
    city: string;
  },
): string {
  const low = formatMoney(lang, living.min, living.currency);
  const amount =
    living.max !== null && living.max !== living.min
      ? `${low}–${formatMoney(lang, living.max, living.currency)}`
      : low;
  return t(living.kind === 'university' ? 'cost.living.university' : 'cost.living.city', {
    amount,
    city: living.city,
  });
}

// ---------------------------------------------------------------------------
// Find my match
// ---------------------------------------------------------------------------

/** A reason chip on a match card ("Fits your budget", "Taught in English"). */
export function reasonLabel(
  t: Translate,
  code: ReasonCode,
  ctx: { language: string; lang: Lang },
): string {
  if (code === 'language')
    return t('match.reason.language', { language: languageName(ctx.lang, ctx.language) });
  return t(`match.reason.${code}` as MessageKey);
}

/** A warning on a match card ("Cost not confirmed", "Deadline in 12 days"). */
export function warningLabel(t: Translate, w: Warning): string {
  if (w.code === 'deadline_soon') return t('match.warning.deadline_soon', { days: String(w.days) });
  return t(`match.warning.${w.code}` as MessageKey);
}
