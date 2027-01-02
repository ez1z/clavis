/**
 * Find my match candidates: the visible bachelor's programs that
 * pass the coarse filters (countries, fields, languages), with everything the
 * scoring needs: requirements, admission level, city facts, the confirmed
 * first-year cost, open scholarships and pre-year pathways. One main query
 * plus one parallel round for the details; every lookup uses an index. The
 * result is cached per data version, language and filters (never per grade,
 * budget or priority, which the scoring applies afterwards).
 */
import {
  asc,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  notExists,
  notInArray,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { Lang } from '../../i18n/config.ts';
import type { Db } from '../db/client.ts';
import {
  all,
  any,
  COLLEGE_KEYS,
  loadTexts,
  localCompetitiveness,
  mainVisible,
  openScholarship,
  pick,
  pre,
  preC,
  preU,
  preVisible,
  PROGRAM_KEYS,
  pw,
  rowToCityFacts,
  sch,
  sp,
  su,
  textRequest,
  toCompetitiveness,
  toSummary,
  UNIVERSITY_KEYS,
} from '../db/queries.ts';
import {
  cityCosts,
  cityFacts,
  countries,
  currencyRates,
  pathwayColleges,
  programs,
  universities,
} from '../db/schema.ts';
import type { Coverage, Field, TriState } from '../db/values.ts';
import { withMinimums } from '../requirements.ts';
import type { MatchAnswers } from './draft.ts';
import type { SuggestedMajor } from './interests.ts';
import type { MatchCandidate } from './score.ts';
import { CANDIDATE_CAP } from './tuning.ts';

/** Languages the student can pick by name; any other is reached through a language year. */
const NAMED_LANGUAGES = ['en', 'ru', 'tr'];

/** The filters that decide which programs are candidates; sorted and deduplicated. */
export interface CoarseFilters {
  countries: string[];
  fields: Field[];
  languages: string[];
  /** "Another language, after a language year". */
  otherLanguages: boolean;
}

const sortedSet = <T extends string>(values: readonly T[]): T[] => [...new Set(values)].sort();

export function coarseFilters(a: MatchAnswers, majors: SuggestedMajor[]): CoarseFilters {
  const anyLanguage = a.languages.includes('any');
  return {
    countries: a.countries === 'any' ? [] : sortedSet(a.countries),
    fields: sortedSet(a.knowsMajor ? a.fields : majors.map((m) => m.field)),
    languages: anyLanguage ? [] : sortedSet(a.languages.filter((l) => NAMED_LANGUAGES.includes(l))),
    otherLanguages: !anyLanguage && a.languages.includes('other_after_year'),
  };
}

/** `column in (…)` for any number of values, bound as one JSON parameter (D1 binds at most 100). */
function inList(column: AnySQLiteColumn, values: readonly (string | number)[]): SQL {
  return sql`${column} in (select value from json_each(${JSON.stringify([...new Set(values)])}))`;
}

/** A local amount in USD: null for a currency without a rate. */
function inUsd(amount: SQL, currency: SQL): SQL {
  return sql`(case when ${currency} = 'USD' then ${amount} else ${amount} / (select ${currencyRates.perUsd} from ${currencyRates} where ${currencyRates.code} = ${currency}) end)`;
}

/** Confirmed yearly living cost in USD: the university's own figure, else its city's estimate. */
function livingKnownUsd(): SQL {
  const country = sql`coalesce(${universities.countryCode}, ${pathwayColleges.countryCode})`;
  const city = sql`coalesce(${universities.city}, ${pathwayColleges.city})`;
  const ownLiving = sql`(case when ${universities.livingCostMonthMin} is not null and ${universities.livingCostLastChecked} is not null and ${universities.livingCostSourceUrl} is not null then ${inUsd(sql`${universities.livingCostMonthMin} * 12.0`, sql`${universities.livingCostCurrency}`)} end)`;
  const cityLiving = sql`(select ${inUsd(sql`${cityCosts.livingCostMonthMin} * 12.0`, sql`${cityCosts.currency}`)} from ${cityCosts} where ${cityCosts.countryCode} = ${country} and ${cityCosts.city} = ${city})`;
  return sql`coalesce(${ownLiving}, ${cityLiving})`;
}

/**
 * The confirmed part of a program's first-year cost in USD: tuition, plus
 * living costs (the university's own figure, else its city's estimate, low
 * end) and the country's visa and permit fees where they are confirmed and
 * have a rate. A part that isn't confirmed counts as nothing, the same way the
 * program page's "Total so far" does; nothing is guessed.
 */
export function firstYearKnownUsd(): SQL {
  const country = sql`coalesce(${universities.countryCode}, ${pathwayColleges.countryCode})`;
  const visa = sql`(select ${inUsd(sql`${countries.visaFeeAmount} * 1.0`, sql`${countries.visaFeeCurrency}`)} from ${countries} where ${countries.code} = ${country} and ${countries.visaFeeLastChecked} is not null and ${countries.visaFeeSourceUrl} is not null)`;
  return sql`(${programs.tuitionPerYearUsd} + coalesce(${livingKnownUsd()}, 0) + coalesce(${visa}, 0))`;
}

/** Visible bachelor's programs passing the coarse filters, Ministry-approved first. */
export function matchCandidatesQuery(db: Db, f: CoarseFilters, only?: SQL) {
  const country = sql`coalesce(${universities.countryCode}, ${pathwayColleges.countryCode})`;
  const languageYear = db
    .select({ one: sql`1` })
    .from(pw)
    .innerJoin(pre, eq(pre.id, pw.fromProgramId))
    .leftJoin(preU, eq(preU.id, pre.universityId))
    .leftJoin(preC, eq(preC.id, pre.collegeId))
    .where(all(eq(pw.toProgramId, programs.id), eq(pre.level, 'language'), preVisible));
  const language =
    f.languages.length === 0 && !f.otherLanguages
      ? undefined
      : any(
          f.languages.length > 0 ? inArray(programs.languageOfStudy, f.languages) : undefined,
          f.otherLanguages
            ? all(notInArray(programs.languageOfStudy, NAMED_LANGUAGES), exists(languageYear))
            : undefined,
        );

  return db
    .select({
      program: pick(programs, PROGRAM_KEYS),
      requirements: programs.requirements,
      own: {
        competitiveness: programs.competitiveness,
        competitivenessBasis: programs.competitivenessBasis,
        competitivenessSourceUrl: programs.competitivenessSourceUrl,
        competitivenessLastChecked: programs.competitivenessLastChecked,
      },
      university: pick(universities, UNIVERSITY_KEYS),
      universityLevel: {
        competitiveness: universities.competitiveness,
        competitivenessBasis: universities.competitivenessBasis,
        competitivenessSourceUrl: universities.competitivenessSourceUrl,
        competitivenessLastChecked: universities.competitivenessLastChecked,
      },
      college: pick(pathwayColleges, COLLEGE_KEYS),
      firstYearUsd: sql<number | null>`${firstYearKnownUsd()}`,
      livingConfirmed: sql<number>`(${livingKnownUsd()} is not null)`,
    })
    .from(programs)
    .leftJoin(universities, eq(universities.id, programs.universityId))
    .leftJoin(pathwayColleges, eq(pathwayColleges.id, programs.collegeId))
    .where(
      all(
        eq(programs.published, true),
        eq(programs.level, 'bachelor'),
        mainVisible,
        f.countries.length > 0 ? inArray(country, f.countries) : undefined,
        f.fields.length > 0 ? inArray(programs.field, f.fields) : undefined,
        language,
        only,
      ),
    )
    .orderBy(desc(sql`coalesce(${universities.ministryStatus} = 'approved', 0)`), asc(programs.id))
    .limit(CANDIDATE_CAP);
}

/** The details of a set of candidates: pre-years, open scholarships (three ways) and city facts. */
export function candidateDetailQueries(
  db: Db,
  ids: { programs: number[]; universities: number[]; countries: string[] },
  today: string,
) {
  const scholarship = { id: sch.id, coverage: sch.coverage, openToTurkmen: sch.openToTurkmen };
  return {
    pathways: db
      .select({
        to: pw.toProgramId,
        from: pre.id,
        level: pre.level,
        years: pre.durationYears,
        ieltsMin: sql<number | null>`json_extract(${pre.requirements}, '$.ieltsMin')`,
      })
      .from(pw)
      .innerJoin(pre, eq(pre.id, pw.fromProgramId))
      .leftJoin(preU, eq(preU.id, pre.universityId))
      .leftJoin(preC, eq(preC.id, pre.collegeId))
      .where(all(inList(pw.toProgramId, ids.programs), preVisible)),
    byProgram: db
      .select({ programId: sp.programId, ...scholarship })
      .from(sp)
      .innerJoin(sch, eq(sch.id, sp.scholarshipId))
      .where(all(inList(sp.programId, ids.programs), openScholarship(today))),
    byUniversity: db
      .select({ universityId: su.universityId, ...scholarship })
      .from(su)
      .innerJoin(sch, eq(sch.id, su.scholarshipId))
      .where(all(inList(su.universityId, ids.universities), openScholarship(today))),
    // A scholarship linked to no program and no university is for its whole country.
    byCountry: db
      .select({ countryCode: sch.countryCode, ...scholarship })
      .from(sch)
      .where(
        all(
          inList(sch.countryCode, ids.countries),
          openScholarship(today),
          notExists(
            db
              .select({ one: sql`1` })
              .from(sp)
              .where(eq(sp.scholarshipId, sch.id)),
          ),
          notExists(
            db
              .select({ one: sql`1` })
              .from(su)
              .where(eq(su.scholarshipId, sch.id)),
          ),
        ),
      ),
    cities: db.select().from(cityFacts).where(inList(cityFacts.countryCode, ids.countries)),
  };
}

interface Grant {
  id: number;
  coverage: Coverage;
  openToTurkmen: TriState;
}

async function queryCandidates(
  db: Db,
  f: CoarseFilters,
  { lang, today }: { lang: Lang; today: string },
  only?: SQL,
): Promise<MatchCandidate[]> {
  const rows = await matchCandidatesQuery(db, f, only);
  if (rows.length === 0) return [];
  const countryOf = (r: (typeof rows)[number]) =>
    r.university?.countryCode ?? r.college?.countryCode ?? '';
  const cityOf = (r: (typeof rows)[number]) => r.university?.city ?? r.college?.city ?? '';
  const ids = {
    programs: rows.map((r) => r.program.id),
    universities: rows.flatMap((r) => (r.university ? [r.university.id] : [])),
    countries: [...new Set(rows.map(countryOf))],
  };
  const q = candidateDetailQueries(db, ids, today);
  const [texts, pathwayRows, byProgram, byUniversity, byCountry, cityRows] = await Promise.all([
    loadTexts(db, lang, textRequest(rows), ['name', 'competitiveness_basis']),
    q.pathways,
    q.byProgram,
    q.byUniversity,
    q.byCountry,
    q.cities,
  ]);

  const group = <T, K>(list: T[], key: (item: T) => K) => {
    const map = new Map<K, T[]>();
    for (const item of list) map.set(key(item), [...(map.get(key(item)) ?? []), item]);
    return map;
  };
  const pathwaysTo = group(pathwayRows, (p) => p.to);
  const grantsOfProgram = group(byProgram, (g) => g.programId);
  const grantsOfUniversity = group(byUniversity, (g) => g.universityId);
  const grantsOfCountry = group(byCountry, (g) => g.countryCode);
  const facts = new Map(cityRows.map((c) => [`${c.countryCode}/${c.city}`, c]));

  return rows.map((r) => {
    const grants = new Map<number, Grant>();
    for (const g of [
      ...(grantsOfProgram.get(r.program.id) ?? []),
      ...(r.university ? (grantsOfUniversity.get(r.university.id) ?? []) : []),
      ...(grantsOfCountry.get(countryOf(r)) ?? []),
    ]) {
      grants.set(g.id, g);
    }
    return {
      program: {
        ...toSummary(r.program, r.university, r.college, texts),
        shortestTotalYears: null,
      },
      requirements: withMinimums(r.requirements),
      // Drizzle gives null for a joined object whose columns are all null.
      competitiveness:
        localCompetitiveness(r.own && toCompetitiveness(r.own), texts, 'program', r.program.id) ??
        (r.university &&
          localCompetitiveness(
            r.universityLevel && toCompetitiveness(r.universityLevel),
            texts,
            'university',
            r.university.id,
          )),
      city: rowToCityFacts(facts.get(`${countryOf(r)}/${cityOf(r)}`)),
      firstYearUsd: r.firstYearUsd === null ? null : Math.round(r.firstYearUsd),
      livingConfirmed: Boolean(r.livingConfirmed),
      scholarships: [...grants.values()].map((g) => ({
        coverage: g.coverage,
        openToTurkmen: g.openToTurkmen,
      })),
      pathways: (pathwaysTo.get(r.program.id) ?? [])
        .filter((p) => p.level === 'foundation' || p.level === 'language')
        .map((p) => ({
          programId: p.from,
          level: p.level as 'foundation' | 'language',
          years: p.years,
          ieltsMin: p.ieltsMin,
        })),
    };
  });
}

/**
 * The bachelor's programs of one record (a program by id, or all of a
 * university's), with no coarse filters, for "Does this fit me?". Not cached:
 * it is a handful of rows, read by primary key and index.
 */
export function loadRecordCandidates(
  db: Db,
  scope: { programId: number } | { universityId: number },
  opts: { lang: Lang; today: string },
): Promise<MatchCandidate[]> {
  const none: CoarseFilters = { countries: [], fields: [], languages: [], otherLanguages: false };
  const only =
    'programId' in scope
      ? eq(programs.id, scope.programId)
      : eq(programs.universityId, scope.universityId);
  return queryCandidates(db, none, opts, only);
}

/** Candidates, from the cache when one is given (keyed by data version, language, filters and day). */
export async function loadCandidates(
  db: Db,
  f: CoarseFilters,
  opts: { lang: Lang; today: string; cache?: Cache; cacheKeyBase?: string },
): Promise<MatchCandidate[]> {
  const { cache, cacheKeyBase } = opts;
  if (!cache || !cacheKeyBase) return queryCandidates(db, f, opts);
  const params = new URLSearchParams();
  for (const c of f.countries) params.append('countries', c);
  for (const field of f.fields) params.append('fields', field);
  for (const l of f.languages) params.append('languages', l);
  if (f.otherLanguages) params.set('other', '1');
  params.set('today', opts.today);
  const request = new Request(`${cacheKeyBase}/match-candidates/${opts.lang}?${params}`);
  const hit = await cache.match(request);
  if (hit) return (await hit.json()) as MatchCandidate[];
  const candidates = await queryCandidates(db, f, opts);
  await cache.put(
    request,
    new Response(JSON.stringify(candidates), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=600' },
    }),
  );
  return candidates;
}

/** Fields that have at least one visible bachelor's program (majors are only suggested from these). */
export function availableFieldsQuery(db: Db) {
  return db
    .selectDistinct({ field: programs.field })
    .from(programs)
    .leftJoin(universities, eq(universities.id, programs.universityId))
    .leftJoin(pathwayColleges, eq(pathwayColleges.id, programs.collegeId))
    .where(
      all(
        eq(programs.published, true),
        eq(programs.level, 'bachelor'),
        mainVisible,
        isNotNull(programs.field),
      ),
    );
}

export async function availableFields(db: Db): Promise<Set<Field>> {
  const rows = await availableFieldsQuery(db);
  return new Set(rows.flatMap((r) => (r.field ? [r.field] : [])));
}
