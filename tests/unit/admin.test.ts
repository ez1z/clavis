/**
 * /admin logic against a local D1 with the demo seed: record forms in three
 * languages, the publish rule, Last checked on save, delete protection, the
 * audit log, the queues, and the upload checks.
 * Seed facts: university 1 and program 101 are published.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTranslations } from '../../src/i18n/index.ts';
import { ensureProfile } from '../../src/lib/account.ts';
import { diffOf, listAudit } from '../../src/lib/admin/audit.ts';
import { isStale, lastCheckedOnSave, slugify, staleBefore } from '../../src/lib/admin/form.ts';
import { isAdmin } from '../../src/lib/admin/roles.ts';
import { checkImage, fitWithin, webpSize } from '../../src/lib/admin/images.ts';
import {
  decideBadge,
  decidePost,
  decideRequest,
  grantTeamBadge,
  pendingBadges,
  queueCounts,
  reportedPosts,
  requestDecisionSchema,
  requestQueue,
} from '../../src/lib/admin/queues.ts';
import { programsInCurrency, setRateStatements } from '../../src/lib/admin/currency-rates.ts';
import { RECORD_TYPES } from '../../src/lib/admin/types/index.ts';
import { readCityFacts } from '../../src/lib/admin/city-facts.ts';
import {
  readCompetitiveness,
  suggestCompetitiveness,
} from '../../src/lib/admin/competitiveness.ts';
import { parseOtherTests } from '../../src/lib/admin/types/programs.ts';
import {
  auditLog,
  programs,
  requests,
  threads,
  trackerItems,
  translations,
  universities,
  user,
  userBadges,
} from '../../src/lib/db/schema.ts';
import { createThread, reportPost, requestBadge } from '../../src/lib/discussions.ts';
import { createTestDb, TODAY, type TestDb } from './db/test-db.ts';

const t = getTranslations('en');
let db: TestDb;
const ADMIN = 'admin-1';

async function newUser(id: string): Promise<string> {
  await db.db.insert(user).values({ id, name: '', email: `${id}@mail.test`, emailVerified: true });
  await ensureProfile(db.db, id, 'en');
  return id;
}

function form(fields: Record<string, string | string[]>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const v of Array.isArray(value) ? value : [value]) data.append(name, v);
  }
  return data;
}

/** A WebP (lossless) header of the given size, enough for webpSize. */
function webp(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(40);
  bytes.set(
    [...'RIFF'].map((c) => c.charCodeAt(0)),
    0,
  );
  bytes.set(
    [...'WEBPVP8L'].map((c) => c.charCodeAt(0)),
    8,
  );
  bytes[20] = 0x2f;
  const bits = (width - 1) | ((height - 1) << 14);
  bytes.set([bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >>> 24) & 0xff], 21);
  return bytes;
}

beforeAll(async () => {
  db = await createTestDb();
  await db.db.insert(user).values({ id: ADMIN, name: '', email: 'admin@mail.test', role: 'admin' });
}, 60_000);
afterAll(async () => {
  await db?.dispose();
});

describe('helpers', () => {
  it('knows admins by role', () => {
    expect(isAdmin(null)).toBe(false);
    expect(isAdmin({ user: { id: 'x', role: 'student' } } as never)).toBe(false);
    expect(isAdmin({ user: { id: 'x', role: 'admin' } } as never)).toBe(true);
  });

  it('flags records not checked for 12 months', () => {
    expect(staleBefore('2026-12-01')).toBe('2025-12-01');
    expect(isStale('2025-11-30', '2026-12-01')).toBe(true);
    expect(isStale('2025-12-01', '2026-12-01')).toBe(false);
  });

  it('sets Last checked to today unless the admin changed it', () => {
    expect(
      lastCheckedOnSave(
        form({ last_checked: '2025-01-01', last_checked_was: '2025-01-01' }),
        TODAY,
      ),
    ).toBe(TODAY);
    expect(
      lastCheckedOnSave(
        form({ last_checked: '2025-02-02', last_checked_was: '2025-01-01' }),
        TODAY,
      ),
    ).toBe('2025-02-02');
  });

  it('makes slugs and reads other tests', () => {
    expect(slugify('Üniversite of Ankara (Türkiye)')).toBe('universite-of-ankara-turkiye');
    expect(parseOtherTests('SAT: 1200\nGRE')).toEqual([
      { name: 'SAT', min: '1200' },
      { name: 'GRE', min: null },
    ]);
    expect(diffOf({ a: 1, b: 'x' }, { a: 1, b: 'y', c: true })).toEqual({
      b: ['x', 'y'],
      c: [null, true],
    });
  });
});

describe('uploads', () => {
  it('accepts WebP logos up to 128 px and photos up to 1200 px', () => {
    expect(webpSize(webp(128, 96))).toEqual({ width: 128, height: 96 });
    expect(checkImage('logo', webp(128, 128))).toEqual({ ok: true, width: 128, height: 128 });
    expect(checkImage('logo', webp(129, 10))).toEqual({ ok: false, reason: 'dimensions' });
    expect(checkImage('photo', webp(1200, 675)).ok).toBe(true);
  });

  it('refuses anything that is not a WebP', () => {
    const png = new Uint8Array(40);
    png.set([0x89, 0x50, 0x4e, 0x47], 0);
    expect(checkImage('photo', png)).toEqual({ ok: false, reason: 'type' });
    expect(checkImage('logo', new Uint8Array(0))).toEqual({ ok: false, reason: 'size' });
  });

  it('shrinks to fit, never enlarges', () => {
    expect(fitWithin(2400, 1600, 1200)).toEqual({ width: 1200, height: 800 });
    expect(fitWithin(64, 32, 128)).toEqual({ width: 64, height: 32 });
  });
});

describe('record forms', () => {
  const programs_ = RECORD_TYPES.programs;
  const base = {
    name_en: 'Admin Test Program',
    name_tk: 'Synag maksatnamasy',
    name_ru: '',
    slug: '',
    provider: 'university:1',
    level: 'bachelor',
    field: 'computing',
    language_of_study: 'en',
    duration_years: '4',
    tuition_per_year_usd: '',
    intakes: ['9', '2'],
    pre_year_required: 'yes',
    ielts_min: '6.5',
    other_tests_en: 'SAT: 1200',
    other_tests_ru: ' SAT :  1200 ',
    other_tests_tk: '',
    documents: ['passport', 'not-a-document'],
    source_url: '',
    last_checked: '2024-01-01',
    last_checked_was: '2024-01-01',
  };

  it('needs a source to publish', () => {
    const parsed = programs_.parse(form({ ...base, published: 'on' }), TODAY);
    expect(parsed.errors['source_url']?.key).toBe('admin.error.publishNeedsSource');
  });

  it('saves a program with its translation, Last checked today and an audit row', async () => {
    const parsed = programs_.parse(
      form({ ...base, source_url: 'https://example.org/p', published: 'on' }),
      TODAY,
    );
    expect(parsed.errors).toEqual({});
    const saved = await parsed.save(db.db, ADMIN, null, null);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    const [row] = await db.db.select().from(programs).where(eq(programs.id, saved.id));
    expect(row).toMatchObject({
      slug: 'admin-test-program',
      tuitionPerYearUsd: null,
      intakes: [2, 9],
      lastChecked: TODAY,
      published: true,
      requirements: {
        ieltsMin: 6.5,
        otherTests: [{ name: 'SAT', min: '1200' }],
        documents: ['passport'],
      },
    });
    const texts = await db.db
      .select({ lang: translations.lang, field: translations.field, text: translations.text })
      .from(translations)
      .where(eq(translations.entityId, String(saved.id)))
      .orderBy(translations.field);
    expect(texts).toEqual([
      { lang: 'tk', field: 'name', text: 'Synag maksatnamasy' },
      { lang: 'ru', field: 'other_tests', text: 'SAT: 1200' },
    ]);

    const loaded = await programs_.load(db.db, saved.id);
    expect(loaded?.['name']).toEqual({
      en: 'Admin Test Program',
      tk: 'Synag maksatnamasy',
      ru: '',
    });
    expect(loaded?.['other_tests']).toEqual({ en: 'SAT: 1200', tk: '', ru: 'SAT: 1200' });
    expect(programs_.publicPath(loaded ?? {}, 'ru')).toBe('/ru/programs/admin-test-program');

    const audit = await listAudit(db.db, { entityType: 'program', entityId: String(saved.id) });
    expect(audit[0]).toMatchObject({ action: 'create', adminId: ADMIN });
  });

  it('tuition in its official currency sets USD from the rate; both or neither', async () => {
    const pair = programs_.parse(
      form({ ...base, slug: 'tuition-pair', tuition_amount: '5000' }),
      TODAY,
    );
    expect(pair.errors['tuition_currency']?.key).toBe('admin.error.tuitionPair');
    const code = programs_.parse(
      form({ ...base, slug: 'tuition-code', tuition_amount: '5000', tuition_currency: 'pounds' }),
      TODAY,
    );
    expect(code.errors['tuition_currency']?.key).toBe('admin.error.currency');

    const noRate = programs_.parse(
      form({ ...base, slug: 'tuition-myr', tuition_amount: '47000', tuition_currency: 'myr' }),
      TODAY,
    );
    expect(noRate.errors).toEqual({});
    expect(await noRate.save(db.db, ADMIN, null, null)).toEqual({
      ok: false,
      errors: { tuition_currency: { key: 'admin.error.noRate', params: { currency: 'MYR' } } },
    });

    // Seed: GBP at 0.8 per USD. A USD typed by hand gives way to the converted amount.
    const gbp = programs_.parse(
      form({
        ...base,
        slug: 'tuition-gbp',
        tuition_amount: '12000',
        tuition_currency: 'gbp',
        tuition_per_year_usd: '1',
      }),
      TODAY,
    );
    const saved = await gbp.save(db.db, ADMIN, null, null);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const [row] = await db.db.select().from(programs).where(eq(programs.id, saved.id));
    expect(row).toMatchObject({
      tuitionAmount: 12000,
      tuitionCurrency: 'GBP',
      tuitionPerYearUsd: 15000,
    });
    expect(await programs_.load(db.db, saved.id)).toMatchObject({
      tuition_amount: '12000',
      tuition_currency: 'GBP',
      tuition_per_year_usd: '15000',
    });

    const usd = programs_.parse(
      form({ ...base, slug: 'tuition-usd', tuition_amount: '9000', tuition_currency: 'USD' }),
      TODAY,
    );
    const usdSaved = await usd.save(db.db, ADMIN, null, null);
    expect(usdSaved.ok).toBe(true);
    if (!usdSaved.ok) return;
    const [usdRow] = await db.db.select().from(programs).where(eq(programs.id, usdSaved.id));
    expect(usdRow?.tuitionPerYearUsd).toBe(9000);
  });

  it('a new rate converts every program in that currency again', async () => {
    const before = await db.db.select().from(programs).where(eq(programs.tuitionCurrency, 'GBP'));
    expect(before.length).toBeGreaterThan(0);
    expect(await programsInCurrency(db.db, 'GBP')).toBe(before.length);
    const [first, second] = setRateStatements(db.db, 'GBP', 0.75, TODAY);
    await db.db.batch([first, second]);
    const after = await db.db.select().from(programs).where(eq(programs.tuitionCurrency, 'GBP'));
    for (const p of after)
      expect(p.tuitionPerYearUsd).toBe(Math.round((p.tuitionAmount ?? 0) / 0.75));
    // Programs in other currencies, or with USD only, keep their amount.
    const [p101] = await db.db.select().from(programs).where(eq(programs.id, 101));
    expect(p101?.tuitionPerYearUsd).toBe(6000);
    const [p102] = await db.db.select().from(programs).where(eq(programs.id, 102));
    expect(p102?.tuitionPerYearUsd).toBe(7000);
    await db.db.batch(setRateStatements(db.db, 'GBP', 0.8, TODAY));
  });

  it('refuses a taken slug and a bad pathway, with form errors', async () => {
    const parsed = programs_.parse(form({ ...base, slug: 'admin-test-program' }), TODAY);
    const saved = await parsed.save(db.db, ADMIN, null, null);
    expect(saved).toEqual({ ok: false, errors: { slug: { key: 'admin.error.slugTaken' } } });

    const pathway = RECORD_TYPES.pathways.parse(
      form({ from_program_id: '101', to_program_id: '101' }),
      TODAY,
    );
    const bad = await pathway.save(db.db, ADMIN, null, null);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.values(bad.errors)[0]?.key).toBe('admin.error.pathwayLevels');
  });

  it('edits a university: the Ministry status needs a basis, and translations can be removed', async () => {
    const unis = RECORD_TYPES.universities;
    const before = await unis.load(db.db, 1);
    expect(before).not.toBeNull();
    const fields = {
      name_en: 'Demo University 1',
      name_tk: '',
      name_ru: 'Демо-университет 1',
      slug: String(before?.['slug']),
      country_code: String(before?.['country_code']),
      city: 'Edited City',
      ministry_status: 'approved',
      ministry_basis_en: '',
      ministry_basis_tk: 'Diňe türkmençe',
      source_url: 'https://example.org/u1',
      last_checked: TODAY,
      last_checked_was: TODAY,
      published: 'on',
    };
    expect(unis.parse(form(fields), TODAY).errors['ministry_basis']?.key).toBe(
      'admin.error.basisNeeded',
    );
    const parsed = unis.parse(
      form({
        ...fields,
        ministry_basis_en: 'QS 400',
        ministry_basis_tk: 'QS 400-nji orun',
        ministry_basis_ru: 'QS, 400-е место',
      }),
      TODAY,
    );
    expect(parsed.errors).toEqual({});
    expect((await parsed.save(db.db, ADMIN, 1, before)).ok).toBe(true);
    const [u] = await db.db.select().from(universities).where(eq(universities.id, 1));
    expect(u).toMatchObject({ city: 'Edited City', ministryBasis: 'QS 400' });
    const after = await unis.load(db.db, 1);
    expect(after?.['name']).toEqual({ en: 'Demo University 1', tk: '', ru: 'Демо-университет 1' });
    expect(after?.['ministry_basis']).toEqual({
      en: 'QS 400',
      tk: 'QS 400-nji orun',
      ru: 'QS, 400-е место',
    });
    const [audit] = await listAudit(db.db, { entityType: 'university', entityId: '1' });
    expect(audit?.diff).toMatchObject({ city: [before?.['city'], 'Edited City'] });
  });

  it("won't delete a program a student tracks, but deletes others", async () => {
    const student = await newUser('tracker-student');
    await db.db.insert(trackerItems).values({ userId: student, programId: 101 });
    expect(await RECORD_TYPES.programs.remove(db.db, ADMIN, 101)).toEqual({
      ok: false,
      error: 'admin.error.inUse',
    });
    const [p] = await db.db
      .select({ id: programs.id })
      .from(programs)
      .where(eq(programs.slug, 'admin-test-program'));
    expect(await RECORD_TYPES.programs.remove(db.db, ADMIN, p?.id ?? 0)).toEqual({ ok: true });
  });

  it('lists records with search, draft and stale filters', async () => {
    const all = await RECORD_TYPES.universities.list(
      db.db,
      'en',
      { q: '', country: '', published: 'no', stale: false, status: '', level: '', page: 1 },
      TODAY,
    );
    expect(all.rows.length).toBeGreaterThan(0);
    expect(all.rows.every((r) => r.published === false)).toBe(true);
    const found = await RECORD_TYPES.scholarships.list(
      db.db,
      'en',
      {
        q: 'demo-scholarship-1',
        country: '',
        published: '',
        stale: false,
        status: '',
        level: '',
        page: 1,
      },
      TODAY,
    );
    expect(found.rows.map((r) => r.title)).toHaveLength(1);
  });
});

describe('match data in admin', () => {
  const noRankings = { rankingQs: null, rankingThe: null, rankingArwu: null, rankingMoscow: null };

  it('city facts need a source and date per fact', () => {
    const read = readCityFacts({ size: 'big', climate: 'mild', climate_source_url: 'nope' }, TODAY);
    expect(read.errors['size_source_url']).toBe('admin.error.url');
    expect(read.errors['climate_source_url']).toBe('admin.error.url');
    const future = readCityFacts(
      { size: 'big', size_source_url: 'https://example.org/s', size_last_checked: '2099-01-01' },
      TODAY,
    );
    expect(future.errors['size_last_checked']).toBe('admin.error.date');
    const bad = readCityFacts(
      { safety: 'scary', safety_source_url: 'https://example.org/s' },
      TODAY,
    );
    expect(bad.errors['safety']).toBe('admin.error.choice');
  });

  it('an empty city fact clears it; a set one keeps its source and date', () => {
    const read = readCityFacts(
      {
        size: 'big',
        size_source_url: 'https://example.org/size',
        size_last_checked: '',
        climate: '',
        climate_source_url: 'https://example.org/ignored',
      },
      TODAY,
    );
    expect(read.errors).toEqual({});
    expect(read.row).toMatchObject({
      size: 'big',
      sizeSourceUrl: 'https://example.org/size',
      sizeLastChecked: TODAY,
      climate: null,
      climateSourceUrl: null,
      climateLastChecked: null,
      safety: null,
    });
  });

  it('competitiveness needs a basis and a source; empty means not confirmed', () => {
    expect(readCompetitiveness({}, TODAY)).toEqual({ value: null, errors: {} });
    const missing = readCompetitiveness({ competitiveness: 'competitive' }, TODAY);
    expect(missing.errors).toMatchObject({
      competitiveness_basis: 'admin.error.required',
      competitiveness_source_url: 'admin.error.url',
    });
    expect(
      readCompetitiveness(
        {
          competitiveness: 'very_competitive',
          competitiveness_basis: 'Acceptance rate 7%',
          competitiveness_source_url: 'https://example.org/admissions',
        },
        TODAY,
      ),
    ).toEqual({
      value: {
        level: 'very_competitive',
        basis: 'Acceptance rate 7%',
        sourceUrl: 'https://example.org/admissions',
        lastChecked: TODAY,
      },
      errors: {},
    });
    expect(readCompetitiveness({ competitiveness: 'easy' }, TODAY).errors['competitiveness']).toBe(
      'admin.error.choice',
    );
  });

  it('competitiveness suggestion from rankings', () => {
    expect(suggestCompetitiveness({ ...noRankings, rankingQs: 50 })).toBe('very_competitive');
    expect(suggestCompetitiveness({ ...noRankings, rankingQs: 100 })).toBe('very_competitive');
    expect(suggestCompetitiveness({ ...noRankings, rankingThe: 300 })).toBe('competitive');
    expect(suggestCompetitiveness({ ...noRankings, rankingQs: 600, rankingArwu: 450 })).toBe(
      'competitive',
    );
    expect(suggestCompetitiveness({ ...noRankings, rankingMoscow: 600 })).toBe('open');
    expect(suggestCompetitiveness(noRankings)).toBeNull();
  });

  it('suggestion is never saved without the admin choosing it', async () => {
    const unis = RECORD_TYPES.universities;
    // Demo University 4: no admission level yet; QS 300 and Moscow 150.
    const loaded = await unis.load(db.db, 4);
    expect(loaded?.['competitiveness']).toBe('');
    expect(loaded?.['competitiveness_suggestion']).toBe('competitive');
    const fields: Record<string, string> = {};
    for (const [key, value] of Object.entries(loaded ?? {})) {
      if (typeof value === 'string') fields[key] = value;
      else if (value === true) fields[key] = 'on';
      else if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [l, text] of Object.entries(value)) fields[`${key}_${l}`] = String(text);
      }
    }
    const parsed = unis.parse(
      form({ ...fields, last_checked_was: fields['last_checked'] ?? '' }),
      TODAY,
    );
    expect(parsed.errors).toEqual({});
    expect((await parsed.save(db.db, ADMIN, 4, loaded)).ok).toBe(true);
    const [u] = await db.db.select().from(universities).where(eq(universities.id, 4));
    expect(u?.competitiveness).toBeNull();

    const chosen = unis.parse(
      form({
        ...fields,
        last_checked_was: fields['last_checked'] ?? '',
        competitiveness: 'competitive',
        competitiveness_basis_en: 'Acceptance rate 30%',
        competitiveness_source_url: 'https://example.org/u4/admission',
      }),
      TODAY,
    );
    expect(chosen.errors).toEqual({});
    expect((await chosen.save(db.db, ADMIN, 4, loaded)).ok).toBe(true);
    const [after] = await db.db.select().from(universities).where(eq(universities.id, 4));
    expect(after).toMatchObject({
      competitiveness: 'competitive',
      competitivenessBasis: 'Acceptance rate 30%',
      competitivenessLastChecked: TODAY,
    });
  });

  it('a program saves its test minimums (decimal comma too) and its own admission level', async () => {
    const programs_ = RECORD_TYPES.programs;
    const base = {
      name_en: 'Minimums Test Program',
      name_tk: '',
      name_ru: '',
      slug: 'minimums-test-program',
      provider: 'university:1',
      level: 'bachelor',
      field: 'computing',
      language_of_study: 'en',
      duration_years: '4',
      pre_year_required: 'no',
      ielts_min: '6',
      toefl_min: '80',
      duolingo_min: '',
      sat_min: '1200',
      grade_min: '4,5',
      last_checked: TODAY,
      last_checked_was: TODAY,
    };
    const tooHigh = programs_.parse(form({ ...base, sat_min: '1700', grade_min: '6' }), TODAY);
    expect(tooHigh.errors['sat_min']?.key).toBe('admin.error.number');
    expect(tooHigh.errors['grade_min']?.key).toBe('admin.error.number');

    const parsed = programs_.parse(
      form({
        ...base,
        competitiveness: 'very_competitive',
        competitiveness_basis_en: 'Ten places a year',
        competitiveness_basis_tk: 'Ýylda on orun',
        competitiveness_basis_ru: 'Десять мест в год',
        competitiveness_source_url: 'https://example.org/p/admission',
      }),
      TODAY,
    );
    expect(parsed.errors).toEqual({});
    const saved = await parsed.save(db.db, ADMIN, null, null);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const [row] = await db.db.select().from(programs).where(eq(programs.id, saved.id));
    expect(row?.requirements).toMatchObject({
      ieltsMin: 6,
      toeflMin: 80,
      duolingoMin: null,
      satMin: 1200,
      gradeMin5: 4.5,
    });
    expect(row?.competitiveness).toBe('very_competitive');
    const loaded = await programs_.load(db.db, saved.id);
    expect(loaded).toMatchObject({
      toefl_min: '80',
      sat_min: '1200',
      grade_min: '4.5',
      competitiveness_basis: {
        en: 'Ten places a year',
        tk: 'Ýylda on orun',
        ru: 'Десять мест в год',
      },
    });

    // Clearing the level removes its Turkmen and Russian notes too.
    const cleared = programs_.parse(
      form({ ...base, competitiveness_basis_tk: 'Ýylda on orun' }),
      TODAY,
    );
    expect(cleared.errors).toEqual({});
    expect((await cleared.save(db.db, ADMIN, saved.id, loaded)).ok).toBe(true);
    expect((await programs_.load(db.db, saved.id))?.['competitiveness_basis']).toEqual({
      en: '',
      tk: '',
      ru: '',
    });
  });
});

describe('queues', () => {
  it('lists open requests and records each decision in the audit log', async () => {
    const sender = await newUser('requester');
    const [row] = await db.db
      .insert(requests)
      .values({
        userId: sender,
        kind: 'data',
        visibility: 'public',
        entityType: 'program',
        entityId: 101,
        field: 'tuition',
        title: 'Wrong fee',
        proposedValue: '$4,200',
        lang: 'en',
      })
      .returning({ id: requests.id });
    const id = row?.id ?? 0;
    const open = await requestQueue(db.db, t, 'en', { filter: 'open', kind: null });
    expect(open.find((r) => r.id === id)).toMatchObject({
      title: 'Wrong fee',
      adminPath: '/admin/programs/101',
      proposedValue: '$4,200',
    });
    const decision = requestDecisionSchema.parse({
      id: String(id),
      status: 'done',
      hidden: '1',
      adminNote: '  Fixed, thank you.  ',
    });
    expect(await decideRequest(db.db, ADMIN, decision)).toBe(true);
    const [saved] = await db.db.select().from(requests).where(eq(requests.id, id));
    expect(saved).toMatchObject({ status: 'done', hidden: true, adminNote: 'Fixed, thank you.' });
    expect(
      (await requestQueue(db.db, t, 'en', { filter: 'open', kind: null })).some((r) => r.id === id),
    ).toBe(false);
    expect(
      (await requestQueue(db.db, t, 'en', { filter: 'done', kind: 'data' })).some(
        (r) => r.id === id,
      ),
    ).toBe(true);
    const audit = await db.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityType, 'request'), eq(auditLog.entityId, String(id))));
    expect(audit).toHaveLength(1);
    expect(audit[0]?.diff).toMatchObject({ status: ['new', 'done'] });
    expect(await decideRequest(db.db, ADMIN, { ...decision, id: 999_999 })).toBe(false);
  });

  it('keeps a post an admin restored visible until three new reports', async () => {
    const author = await newUser('author');
    const created = await createThread(db.db, author, {
      topic: 'scholarships',
      title: 'Reported question about visas',
      body: 'Body text that is long enough.',
      postLang: 'en',
      universityId: null,
      programId: null,
    });
    if (!created.ok) throw new Error(created.error);
    const id = created.id;
    for (const r of ['r1', 'r2', 'r3']) {
      await newUser(r);
      await reportPost(db.db, r, { targetType: 'thread', targetId: id, reason: 'spam' });
    }
    const [hidden] = await db.db
      .select({ status: threads.status })
      .from(threads)
      .where(eq(threads.id, id));
    expect(hidden?.status).toBe('hidden');
    const queue = await reportedPosts(db.db, 'en', t);
    expect(queue.find((p) => p.targetId === id)).toMatchObject({ hidden: true, reports: 3 });
    expect((await queueCounts(db.db)).posts).toBeGreaterThan(0);

    await decidePost(db.db, ADMIN, 'thread', id, 'restore');
    await newUser('r4');
    await reportPost(db.db, 'r4', { targetType: 'thread', targetId: id, reason: 'spam' });
    const [open] = await db.db
      .select({ status: threads.status })
      .from(threads)
      .where(eq(threads.id, id));
    expect(open?.status).toBe('open');

    await decidePost(db.db, ADMIN, 'thread', id, 'delete');
    expect(await db.db.select().from(threads).where(eq(threads.id, id))).toEqual([]);
  });

  it('approves "Studies here" requests and gives the team badge by email', async () => {
    const student = await newUser('badge-student');
    const asked = await requestBadge(db.db, student, { universityId: 1, note: 'Year 2' });
    expect(asked).toBe('ok');
    const [pending] = await pendingBadges(db.db, t);
    expect(pending).toMatchObject({ userId: student, note: 'Year 2' });
    await decideBadge(db.db, ADMIN, pending?.id ?? 0, 'approve');
    const [badge] = await db.db.select().from(userBadges).where(eq(userBadges.userId, student));
    expect(badge?.verifiedBy).toBe(ADMIN);

    expect(await grantTeamBadge(db.db, ADMIN, 'nobody@mail.test')).toBe('noUser');
    expect(await grantTeamBadge(db.db, ADMIN, 'Badge-Student@mail.test')).toBe('ok');
    expect(await grantTeamBadge(db.db, ADMIN, 'badge-student@mail.test')).toBe('already');
  });
});
