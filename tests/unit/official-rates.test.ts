/**
 * Official exchange rates (lib/official-rates.ts): reading the Central Bank of
 * Turkmenistan's table, and writing only rates that pass the checks.
 * Seed facts: manat 3.51 per USD, GBP 0.8 per USD, programs 701 and 702 priced in GBP.
 */
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { resetDataVersionMemo } from '../../src/lib/cache.ts';
import {
  applyOfficialTable,
  parseOfficialTable,
  updateOfficialRates,
} from '../../src/lib/official-rates.ts';
import {
  cityCosts,
  countries,
  currencyRates,
  programs,
  settings,
  universities,
} from '../../src/lib/db/schema.ts';
import { createTestDb, TODAY, type TestDb } from './db/test-db.ts';

const row = (code: string, name: string, perUsd: string, nominal: string, manat: string) =>
  `<tr><td><img src="/flags/${code}.png" alt="${code}" title="${code}"></td><td>${name}</td>` +
  `<td>${perUsd}</td><td>${nominal}</td><td>${manat}</td></tr>`;

/** Shaped like the bank's page: flag, name, units per USD, nominal, manat. */
const page = (date: string, rows: string[]) =>
  `<html><body><p>List of exchange rates valid ${date} according to the outcome of transactions</p>` +
  `<table><tr><th></th><th></th><th>USD</th><th></th><th>MANAT</th></tr>${rows.join('')}</table></body></html>`;

const BANK = page('December 1, 2026', [
  row('USD', 'USD DOLLAR', '', '', '3,5000'),
  row('EUR', 'EURO / USD DOLLAR', '1,0819', '', '3,7867'),
  row('GBP', 'BRITISH POUND / USD DOLLAR', '1,2960', '', '4,5360'),
  row('RUB', 'RUSSIAN RUBLE', '82,7996', '100', '4,2271'),
  row('MYR', 'MALAYSIAN RINGGIT', '4,1705', '', '0,8392'),
]);

describe('parseOfficialTable', () => {
  it('reads the date and manat per unit, using the nominal', () => {
    const table = parseOfficialTable(BANK);
    expect(table.date).toBe('2026-12-01');
    expect(table.manatPerUnit.get('USD')).toBe(3.5);
    expect(table.manatPerUnit.get('GBP')).toBe(4.536);
    expect(table.manatPerUnit.get('RUB')).toBeCloseTo(0.042271, 6);
    expect(table.manatPerUnit.has('HUF')).toBe(false);
  });

  it('skips rows without a code or a number', () => {
    const table = parseOfficialTable(
      page('December 1, 2026', [
        '<tr><td>GOLD</td><td></td><td>—</td></tr>',
        row('XYZ', 'BROKEN', '', '', 'n/a'),
      ]),
    );
    expect(table.manatPerUnit.size).toBe(0);
  });
});

describe('applyOfficialTable', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
  }, 60_000);
  afterAll(async () => {
    await t.dispose();
  });

  const setting = async (key: string) =>
    (await t.db.select().from(settings).where(eq(settings.key, key)))[0]?.value;

  it('refuses a table without a usable USD row, and writes nothing', async () => {
    const run = await applyOfficialTable(
      t.db,
      t.kv,
      parseOfficialTable(page('December 1, 2026', [row('GBP', 'POUND', '1', '', '4,5')])),
      TODAY,
    );
    expect(run.ok).toBe(false);
    expect(await setting('usd_tmt_rate')).toBe('3.51');
  });

  it('writes manat and known currencies; programs follow; others keep their rate', async () => {
    await t.db.insert(currencyRates).values({ code: 'HUF', perUsd: 360, rateDate: TODAY });
    const run = await applyOfficialTable(t.db, t.kv, parseOfficialTable(BANK), TODAY);
    expect(run.ok).toBe(true);
    expect(run.date).toBe('2026-12-01');
    expect(run.updated).toEqual(['TMT', 'EUR', 'GBP']);
    expect(run.kept).toEqual([{ code: 'HUF', reason: 'not in the table' }]);
    expect(await setting('usd_tmt_rate')).toBe('3.5');
    expect(await setting('usd_tmt_rate_date')).toBe('2026-12-01');

    const rates = await t.db.select().from(currencyRates);
    // 3.5 / 4.536 manat = 0.771605 pounds per dollar.
    expect(rates.find((r) => r.code === 'GBP')?.perUsd).toBe(0.771605);
    expect(rates.find((r) => r.code === 'HUF')?.perUsd).toBe(360);
    // EUR is the demo Hungary visa fee's currency; MYR isn't used here, so it isn't added.
    expect(rates.map((r) => r.code).sort()).toEqual(['EUR', 'GBP', 'HUF']);

    const gbp = await t.db
      .select({ id: programs.id, usd: programs.tuitionPerYearUsd })
      .from(programs)
      .where(inArray(programs.id, [701, 702]));
    // £24,000 / 0.771605 = $31,104.
    expect(gbp.find((p) => p.id === 701)?.usd).toBe(31104);
  });

  it('keeps a rate that moved more than 20%', async () => {
    const shifted = BANK.replace('4,5360', '9,0000');
    const run = await applyOfficialTable(t.db, t.kv, parseOfficialTable(shifted), TODAY);
    expect(run.updated).toEqual(['TMT', 'EUR']);
    expect(run.kept.find((k) => k.code === 'GBP')?.reason).toMatch(/too far/);
    const [gbp] = await t.db.select().from(currencyRates).where(eq(currencyRates.code, 'GBP'));
    expect(gbp?.perUsd).toBe(0.771605);
  });

  it('never goes back to an older table', async () => {
    const old = BANK.replace('December 1, 2026', 'November 20, 2026');
    const run = await applyOfficialTable(t.db, t.kv, parseOfficialTable(old), TODAY);
    expect(run.updated).toEqual([]);
    expect(run.kept.map((k) => k.reason)).toContain('stored rate is newer');
  });

  it("adds the currency of a country's visa fees", async () => {
    const [country] = await t.db.select({ code: countries.code }).from(countries).limit(1);
    if (!country) throw new Error('no country in the seed');
    await t.db
      .update(countries)
      .set({
        visaFeeAmount: 2838,
        visaFeeCurrency: 'MYR',
        visaFeeLastChecked: TODAY,
        visaFeeSourceUrl: 'https://example.org/fees',
      })
      .where(eq(countries.code, country.code));
    const newer = BANK.replace('December 1, 2026', 'December 2, 2026');
    const run = await applyOfficialTable(t.db, t.kv, parseOfficialTable(newer), TODAY);
    expect(run.updated).toContain('MYR');
  });

  it('adds the currency of living costs, from a city or a university', async () => {
    const [country] = await t.db.select({ code: countries.code }).from(countries).limit(1);
    const [university] = await t.db.select({ id: universities.id }).from(universities).limit(1);
    if (!country || !university) throw new Error('no country or university in the seed');
    await t.db.insert(cityCosts).values({
      countryCode: country.code,
      city: 'Testville',
      livingCostMonthMin: 50000,
      currency: 'RUB',
      lastChecked: TODAY,
      sourceUrl: 'https://example.org/city',
    });
    const dec3 = BANK.replace('December 1, 2026', 'December 3, 2026');
    expect(
      (await applyOfficialTable(t.db, t.kv, parseOfficialTable(dec3), TODAY)).updated,
    ).toContain('RUB');

    await t.db.delete(cityCosts);
    await t.db.delete(currencyRates).where(eq(currencyRates.code, 'RUB'));
    await t.db
      .update(universities)
      .set({
        livingCostMonthMin: 60000,
        livingCostCurrency: 'RUB',
        livingCostLastChecked: TODAY,
        livingCostSourceUrl: 'https://example.org/uni',
      })
      .where(eq(universities.id, university.id));
    const dec4 = BANK.replace('December 1, 2026', 'December 4, 2026');
    expect(
      (await applyOfficialTable(t.db, t.kv, parseOfficialTable(dec4), TODAY)).updated,
    ).toContain('RUB');
  });

  it('reports a failed fetch without throwing', async () => {
    const down = (async () => new Response('nope', { status: 503 })) as unknown as typeof fetch;
    const run = await updateOfficialRates(t.db, t.kv, TODAY, down);
    expect(run).toEqual({ ok: false, error: 'HTTP 503', updated: [], kept: [] });
    const offline = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect((await updateOfficialRates(t.db, t.kv, TODAY, offline)).ok).toBe(false);
  });

  it('reports ok and unrefreshed when kv.put rejects after writing rates', async () => {
    resetDataVersionMemo();
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failingKv = {
      get: async () => '1',
      put: async () => {
        throw new Error('KV put limit');
      },
    } as unknown as KVNamespace;
    try {
      const run = await applyOfficialTable(t.db, failingKv, parseOfficialTable(BANK), TODAY);
      expect(run.ok).toBe(true);
      expect(run.updated.length).toBeGreaterThan(0);
      expect(run.unrefreshed).toBe(true);
      expect(err).toHaveBeenCalledOnce();
    } finally {
      err.mockRestore();
    }
  });
});
