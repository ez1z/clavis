/**
 * Official exchange rates from the Central Bank of Turkmenistan, fetched by the
 * daily cron (src/lib/scheduled.ts) and by "Update now" in /admin/settings.
 *
 * The bank publishes one table per working day (Monday to Saturday, around 09:10
 * Ashgabat). Each row has the currency (its flag image's alt or title), an
 * optional nominal (10, 100, 1000…; empty means 1) and manat for that nominal.
 * Manat per US dollar comes from the USD row; units of another currency per
 * dollar are (manat per dollar) / (manat per unit).
 *
 * Nothing is written unless it passes the checks below; otherwise the rates set
 * in /admin/settings stay, so they are the fallback when the bank's page is down
 * or changes shape.
 */
import { and, isNotNull, ne, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { bumpDataVersion } from './cache.ts';
import { setRateStatements } from './admin/currency-rates.ts';
import type { Db } from './db/client.ts';
import {
  cityCosts,
  countries,
  currencyRates,
  programs,
  settings,
  universities,
} from './db/schema.ts';

export const OFFICIAL_RATES_URL = 'https://www.cbt.tm/kurs/kurs_today_en.html';

/** 04:30 UTC (09:30 Ashgabat), after the bank publishes. */
export const RATES_CRON = '30 4 * * *';

/** A new rate more than this far from the stored one (either way) is refused. */
export const MAX_DAILY_CHANGE = 0.2;

const NOMINALS = new Set([1, 10, 100, 1000, 10000, 100000]);
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

export interface OfficialTable {
  /** `YYYY-MM-DD` the table is valid for, or null if the page doesn't say. */
  date: string | null;
  /** Manat for 1 unit of each currency, by ISO code (USD included). */
  manatPerUnit: Map<string, number>;
}

/** "3,5000" or "3.5" → 3.5; anything else → null. */
function number(text: string): number | null {
  const clean = text.replace(/\s|&nbsp;/g, '');
  if (!/^\d+(?:[.,]\d+)?$/.test(clean)) return null;
  return Number(clean.replace(',', '.'));
}

function cellText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function tableDate(html: string): string | null {
  const text = cellText(html).replace(/\s+/g, ' ');
  const pad = (n: number) => String(n).padStart(2, '0');
  const words = /valid\s+([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/i.exec(text);
  if (words) {
    const month = MONTHS.indexOf((words[1] ?? '').toLowerCase()) + 1;
    if (month > 0) return `${words[3]}-${pad(month)}-${pad(Number(words[2]))}`;
  }
  const dots = /\b(\d{2})\.(\d{2})\.(\d{4})\b/.exec(text);
  if (dots) return `${dots[3]}-${dots[2]}-${dots[1]}`;
  return null;
}

/** Reads the bank's table page. Rows it can't read are left out. */
export function parseOfficialTable(html: string): OfficialTable {
  const manatPerUnit = new Map<string, number>();
  for (const row of html.split(/<tr[\s>]/i).slice(1)) {
    const body = row.split(/<\/tr>/i)[0] ?? '';
    const code = /(?:alt|title)\s*=\s*["']([A-Z]{3})["']/.exec(body)?.[1];
    if (!code || manatPerUnit.has(code)) continue;
    const cells = [...body.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
      cellText(m[1] ?? ''),
    );
    const manat = number(cells.at(-1) ?? '');
    if (manat === null || manat <= 0) continue;
    const nominal = number(cells.at(-2) ?? '');
    const per = nominal !== null && NOMINALS.has(nominal) ? nominal : 1;
    manatPerUnit.set(code, manat / per);
  }
  return { date: tableDate(html), manatPerUnit };
}

export interface RatesRun {
  ok: boolean;
  /** Why nothing was written (fetch failed, no USD row, …). */
  error?: string;
  date?: string;
  /** Codes written, with 'TMT' for the manat rate. */
  updated: string[];
  /** Codes kept as they were, with the reason. */
  kept: { code: string; reason: string }[];
  /** Rates were written, but public pages could not be refreshed (data_version). */
  unrefreshed?: true;
}

function tooFar(next: number, before: number | null | undefined): boolean {
  if (typeof before !== 'number' || !(before > 0)) return false;
  return Math.abs(next / before - 1) > MAX_DAILY_CHANGE;
}

/**
 * Writes the table's rates: the manat rate, and units per dollar for every
 * currency already in `currency_rates`, used by a program, a country's visa
 * fees or a university's or city's living costs. USD-priced programs follow,
 * as when an admin saves a rate. Pages refresh when anything changed.
 */
export async function applyOfficialTable(
  db: Db,
  kv: KVNamespace,
  table: OfficialTable,
  today: string,
): Promise<RatesRun> {
  const usd = table.manatPerUnit.get('USD');
  if (!usd || usd < 1 || usd > 100) {
    return { ok: false, error: 'no usable USD row', updated: [], kept: [] };
  }
  const date = table.date && table.date <= today ? table.date : today;

  const [stored, rates, used, visaUsed, livingUsed, cityUsed] = await Promise.all([
    db
      .select()
      .from(settings)
      .where(sql`${settings.key} in ('usd_tmt_rate', 'usd_tmt_rate_date')`),
    db.select().from(currencyRates),
    db
      .selectDistinct({ code: programs.tuitionCurrency })
      .from(programs)
      .where(and(isNotNull(programs.tuitionCurrency), ne(programs.tuitionCurrency, 'USD'))),
    db
      .selectDistinct({ code: countries.visaFeeCurrency })
      .from(countries)
      .where(and(isNotNull(countries.visaFeeCurrency), ne(countries.visaFeeCurrency, 'USD'))),
    db
      .selectDistinct({ code: universities.livingCostCurrency })
      .from(universities)
      .where(
        and(isNotNull(universities.livingCostCurrency), ne(universities.livingCostCurrency, 'USD')),
      ),
    db
      .selectDistinct({ code: cityCosts.currency })
      .from(cityCosts)
      .where(ne(cityCosts.currency, 'USD')),
  ]);
  const setting = (key: string) => stored.find((r) => r.key === key)?.value;

  const statements: BatchItem<'sqlite'>[] = [];
  const updated: string[] = [];
  const kept: RatesRun['kept'] = [];

  const storedUsd = Number(setting('usd_tmt_rate'));
  const storedUsdDate = setting('usd_tmt_rate_date');
  if (storedUsdDate && storedUsdDate > date) {
    kept.push({ code: 'TMT', reason: 'stored rate is newer' });
  } else if (tooFar(usd, storedUsd)) {
    kept.push({ code: 'TMT', reason: `too far from ${storedUsd}` });
  } else {
    const upsert = (key: string, value: string) =>
      db
        .insert(settings)
        .values({ key, value })
        .onConflictDoUpdate({ target: settings.key, set: { value } });
    statements.push(upsert('usd_tmt_rate', String(usd)), upsert('usd_tmt_rate_date', date));
    updated.push('TMT');
  }

  const codes = new Set(rates.map((r) => r.code));
  for (const u of [...used, ...visaUsed, ...livingUsed, ...cityUsed]) if (u.code) codes.add(u.code);
  for (const code of [...codes].sort()) {
    const manat = table.manatPerUnit.get(code);
    if (!manat) {
      kept.push({ code, reason: 'not in the table' });
      continue;
    }
    const perUsd = Number((usd / manat).toPrecision(6));
    const before = rates.find((r) => r.code === code);
    if (!Number.isFinite(perUsd) || perUsd <= 0) {
      kept.push({ code, reason: 'unusable value' });
    } else if (before && before.rateDate > date) {
      kept.push({ code, reason: 'stored rate is newer' });
    } else if (tooFar(perUsd, before?.perUsd)) {
      kept.push({ code, reason: `too far from ${before?.perUsd}` });
    } else {
      statements.push(...setRateStatements(db, code, perUsd, date));
      updated.push(code);
    }
  }

  const [first, ...rest] = statements;
  if (first) {
    await db.batch([first, ...rest]);
    try {
      await bumpDataVersion(kv);
    } catch (error) {
      console.error('[clavis official-rates] saved, but data_version was not bumped', error);
      return { ok: true, date, updated, kept, unrefreshed: true };
    }
  }
  return { ok: true, date, updated, kept };
}

/** Fetches the bank's page and applies it. Never throws: failures come back in `error`. */
export async function updateOfficialRates(
  db: Db,
  kv: KVNamespace,
  today: string,
  fetcher: typeof fetch = fetch,
): Promise<RatesRun> {
  let html: string;
  try {
    const res = await fetcher(OFFICIAL_RATES_URL, {
      headers: { 'user-agent': 'Clavis exchange rate check' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}`, updated: [], kept: [] };
    html = await res.text();
  } catch (error) {
    return { ok: false, error: String(error), updated: [], kept: [] };
  }
  try {
    return await applyOfficialTable(db, kv, parseOfficialTable(html), today);
  } catch (error) {
    return { ok: false, error: String(error), updated: [], kept: [] };
  }
}
