/**
 * The Ministry of Education's own list of foreign universities, for the
 * "Check a university" page (/[lang]/check): search it by name or browse it
 * by country. Rows are spelled as the Ministry spells them; a row that names a
 * Clavis university links to its page. See ministryLists in schema.ts.
 */
import { and, asc, count, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { Lang } from '../i18n/config.ts';
import type { Db } from './db/client.ts';
import { ministryListEntries, ministryLists, universities } from './db/schema.ts';
import { toFtsQuery } from './db/search-index.ts';
import { CHECK_PAGE_SIZE, type CheckQuery } from './check-query.ts';

export { CHECK_PAGE_SIZE, parseCheckQuery, serializeCheckQuery } from './check-query.ts';
export type { CheckQuery } from './check-query.ts';

export interface MinistryListInfo {
  id: number;
  title: string;
  sourceUrl: string;
  lastChecked: string;
  rowsRead: number;
  complete: boolean;
  note: string | null;
}

function pick(lang: Lang, en: string, tk: string, ru: string): string {
  return lang === 'tk' ? tk : lang === 'ru' ? ru : en;
}

/** The list the page shows: the most recently checked one, or null before any is loaded. */
export async function getMinistryList(db: Db, lang: Lang): Promise<MinistryListInfo | null> {
  const [row] = await db
    .select()
    .from(ministryLists)
    .orderBy(desc(ministryLists.lastChecked), desc(ministryLists.id))
    .limit(1);
  if (!row) return null;
  const note = pick(lang, row.noteEn ?? '', row.noteTk ?? '', row.noteRu ?? '') || row.noteEn;
  return {
    id: row.id,
    title: pick(lang, row.titleEn, row.titleTk, row.titleRu),
    sourceUrl: row.sourceUrl,
    lastChecked: row.lastChecked,
    rowsRead: row.rowsRead,
    complete: row.complete,
    note: note || null,
  };
}

export interface MinistryCountry {
  code: string;
  name: string;
  rows: number;
}

/** The country list as a query builder (not yet run), so tests can read its plan. */
export function ministryCountriesQuery(db: Db, lang: Lang, listId: number) {
  const e = ministryListEntries;
  const nameColumn = lang === 'tk' ? e.countryTk : lang === 'ru' ? e.countryRu : e.countryEn;
  return db
    .select({ code: e.countryCode, name: sql<string>`min(${nameColumn})`, rows: count() })
    .from(e)
    .where(eq(e.listId, listId))
    .groupBy(e.countryCode);
}

/** Every country on the list with its row count, by name in the page language. */
export async function ministryCountries(
  db: Db,
  lang: Lang,
  listId: number,
): Promise<MinistryCountry[]> {
  const rows = await ministryCountriesQuery(db, lang, listId);
  return rows.sort((a, b) => a.name.localeCompare(b.name, lang));
}

export interface MinistryRow {
  id: number;
  position: number;
  name: string;
  country: string;
  passes: boolean;
  /** The Clavis university this row names, when it is published. */
  university: { slug: string; name: string; city: string } | null;
}

export interface MinistryResults {
  rows: MinistryRow[];
  total: number;
}

/** Matches ministry_search; rowid is the entry id. */
function textMatch(fts: string): SQL {
  return sql`${ministryListEntries.id} in (select rowid from ministry_search where ministry_search match ${fts})`;
}

function rowsWhere(listId: number, query: CheckQuery): SQL | undefined {
  const fts = toFtsQuery(query.q);
  const e = ministryListEntries;
  return and(
    // With search words, the few matching ids drive the query (`+` keeps SQLite
    // off the list_id index, which would read every row of the list).
    fts ? sql`+${e.listId} = ${listId}` : eq(e.listId, listId),
    query.country ? eq(e.countryCode, query.country) : undefined,
    fts ? textMatch(fts) : undefined,
  );
}

/** One page of matching rows as a query builder (not yet run), so tests can read its plan. */
export function ministryRowsQuery(
  db: Db,
  lang: Lang,
  listId: number,
  query: CheckQuery,
  pageSize = CHECK_PAGE_SIZE,
) {
  const e = ministryListEntries;
  const countryColumn = lang === 'tk' ? e.countryTk : lang === 'ru' ? e.countryRu : e.countryEn;
  return db
    .select({
      id: e.id,
      position: e.position,
      name: e.name,
      country: countryColumn,
      passes: e.passes,
      slug: universities.slug,
      universityName: universities.name,
      city: universities.city,
    })
    .from(e)
    .leftJoin(
      universities,
      and(eq(universities.id, e.universityId), eq(universities.published, true)),
    )
    .where(rowsWhere(listId, query))
    .orderBy(asc(e.name), asc(e.position))
    .limit(pageSize)
    .offset((query.page - 1) * pageSize);
}

/**
 * Rows matching the search words and/or the country, a page at a time, by
 * name. Null when neither is given (the page shows the country list instead).
 */
export async function searchMinistryList(
  db: Db,
  lang: Lang,
  listId: number,
  query: CheckQuery,
  pageSize = CHECK_PAGE_SIZE,
): Promise<MinistryResults | null> {
  if (!toFtsQuery(query.q) && !query.country) return null;
  const [rows, totals] = await Promise.all([
    ministryRowsQuery(db, lang, listId, query, pageSize),
    db.select({ n: count() }).from(ministryListEntries).where(rowsWhere(listId, query)),
  ]);
  return {
    total: totals[0]?.n ?? 0,
    rows: rows.map((r) => ({
      id: r.id,
      position: r.position,
      name: r.name,
      country: r.country,
      passes: r.passes,
      university:
        r.slug && r.universityName && r.city
          ? { slug: r.slug, name: r.universityName, city: r.city }
          : null,
    })),
  };
}

/** A name with its accents and dotless i folded, so "Yildiz" and "Pecs" find it too. */
export function foldName(name: string): string {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').replace(/ı/g, 'i').toLowerCase();
}

/** At most 100 bound parameters per D1 statement; two per row. */
const ROWS_PER_INSERT = 50;

/**
 * Rebuilds ministry_search from the entries: the Ministry's spelling, a folded
 * copy, the country in all three languages and the linked Clavis university's
 * name and city. Runs from the seed and after a list is loaded.
 */
export async function rebuildMinistrySearch(db: Db): Promise<number> {
  const e = ministryListEntries;
  const rows = await db
    .select({
      id: e.id,
      name: e.name,
      countryEn: e.countryEn,
      countryTk: e.countryTk,
      countryRu: e.countryRu,
      universityName: universities.name,
      city: universities.city,
    })
    .from(e)
    .leftJoin(universities, eq(universities.id, e.universityId));
  const bodies = rows.map((r) => ({
    id: r.id,
    body: [
      ...new Set([
        r.name,
        foldName(r.name),
        r.countryEn,
        r.countryTk,
        r.countryRu,
        r.universityName ?? '',
        r.city ?? '',
      ]),
    ]
      .filter(Boolean)
      .join(' \n'),
  }));
  const d1 = db.$client;
  const statements: D1PreparedStatement[] = [d1.prepare('delete from ministry_search')];
  for (let i = 0; i < bodies.length; i += ROWS_PER_INSERT) {
    const chunk = bodies.slice(i, i + ROWS_PER_INSERT);
    statements.push(
      d1
        .prepare(
          `insert into ministry_search (rowid, body) values ${chunk.map(() => '(?, ?)').join(', ')}`,
        )
        .bind(...chunk.flatMap((r) => [r.id, r.body])),
    );
  }
  await d1.batch(statements);
  return bodies.length;
}

export interface ClavisMatch {
  slug: string;
  name: string;
  city: string;
  ministryStatus: 'approved' | 'not_listed' | 'unchecked';
}

/**
 * Published Clavis universities that match the search words, for "Also in
 * Clavis" under the results: a branch campus, say, that the Ministry's list
 * names only by its main university. At most five.
 */
export async function clavisMatches(db: Db, q: string | null): Promise<ClavisMatch[]> {
  const fts = toFtsQuery(q);
  if (!fts) return [];
  return db
    .select({
      slug: universities.slug,
      name: universities.name,
      city: universities.city,
      ministryStatus: universities.ministryStatus,
    })
    .from(universities)
    .where(
      and(
        eq(universities.published, true),
        sql`${universities.id} in (select rowid from university_search where university_search match ${fts})`,
      ),
    )
    .orderBy(asc(universities.name))
    .limit(5);
}
