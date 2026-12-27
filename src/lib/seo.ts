/**
 * What search engines and AI assistants read besides the page itself:
 * schema.org JSON-LD, Open Graph locales and the meta description of record
 * pages. Built only from facts a page already shows; a fact that isn't
 * confirmed is left out, never filled with a guess (CLAUDE.md).
 */
import type { Lang, Translate } from '../i18n';
import type { Coverage, MinistryStatus, ProgramLevel } from './db/values.ts';
import { languageName } from './format.ts';
import { levelLabel, ministryLabel, yearsText } from './view.ts';

export const SITE_NAME = 'Clavis';

/** Open Graph locale of each page language. */
export const OG_LOCALE: Record<Lang, string> = { tk: 'tk_TM', ru: 'ru_RU', en: 'en_US' };

type JsonLd = Record<string, unknown>;

/**
 * JSON-LD as the text of a `<script type="application/ld+json">`. `<`, `>` and
 * `&` are written as \u escapes, so no record text can close the script tag
 * (`</script>`) or start a comment, and the JSON still parses to the same value.
 * U+2028 and U+2029 are escaped too, for older JavaScript parsers.
 */
export function jsonLdText(data: JsonLd | JsonLd[]): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** Only http(s) addresses go into structured data (an official site or a source page). */
export function httpUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Drops keys whose value is undefined, so a missing fact is absent rather than null. */
function compact(data: JsonLd): JsonLd {
  return Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
}

/** ISO 8601 duration of a programme: 4 → P4Y, 1.5 → P18M. Undefined when not a positive number. */
export function isoDuration(years: number): string | undefined {
  if (!Number.isFinite(years) || years <= 0) return undefined;
  if (Number.isInteger(years)) return `P${years}Y`;
  const months = Math.round(years * 12);
  return months > 0 ? `P${months}M` : undefined;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const isoDay = (value: string | null | undefined) =>
  value && ISO_DAY.test(value) ? value : undefined;

// ---------------------------------------------------------------------------
// Site-wide
// ---------------------------------------------------------------------------

/** Home: who publishes Clavis and what the site is. */
export function siteLd(origin: string, lang: Lang, description: string): JsonLd[] {
  const organization = `${origin}/#organization`;
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      '@id': organization,
      name: SITE_NAME,
      url: `${origin}/`,
      logo: `${origin}/icon-512.png`,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      '@id': `${origin}/#website`,
      name: SITE_NAME,
      url: `${origin}/${lang}`,
      inLanguage: lang,
      description,
      publisher: { '@id': organization },
    },
  ];
}

/** The breadcrumb trail a page shows, ending with the page itself. */
export function breadcrumbLd(
  origin: string,
  items: { href: string; label: string }[],
  current: { href: string; label: string },
): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [...items, current].map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.label,
      item: new URL(item.href, origin).href,
    })),
  };
}

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

interface Place {
  city: string;
  countryCode: string;
}

const address = (place: Place) => ({
  '@type': 'PostalAddress',
  addressLocality: place.city,
  addressCountry: place.countryCode,
});

export interface UniversityLdFacts extends Place {
  url: string;
  name: string;
  website: string | null;
  sourceUrl: string | null;
}

export function universityLd(u: UniversityLdFacts): JsonLd {
  return compact({
    '@context': 'https://schema.org',
    '@type': 'CollegeOrUniversity',
    '@id': `${u.url}#university`,
    name: u.name,
    url: u.url,
    sameAs: httpUrl(u.website),
    address: address(u),
    subjectOf: sourceRef(u.sourceUrl),
  });
}

/** A pathway college runs foundation and language years; schema.org calls it an EducationalOrganization. */
export function collegeLd(c: UniversityLdFacts): JsonLd {
  return { ...universityLd(c), '@type': 'EducationalOrganization', '@id': `${c.url}#college` };
}

/** The official page the facts come from. */
function sourceRef(sourceUrl: string | null): JsonLd | undefined {
  const url = httpUrl(sourceUrl);
  return url ? { '@type': 'WebPage', url } : undefined;
}

export interface ProgramLdFacts {
  url: string;
  name: string;
  level: ProgramLevel;
  languageOfStudy: string;
  durationYears: number;
  /** Official yearly tuition and its ISO 4217 currency, else USD, else nothing. */
  tuitionAmount: number | null;
  tuitionCurrency: string | null;
  tuitionPerYearUsd: number | null;
  applicationDeadline: string | null;
  sourceUrl: string | null;
  lastChecked: string;
  provider: Place & {
    type: 'university' | 'college';
    name: string;
    url: string;
  };
}

/** Tuition per year as a schema.org Offer; undefined when the cost isn't confirmed. */
function tuitionOffer(p: ProgramLdFacts): JsonLd | undefined {
  const official =
    p.tuitionAmount !== null && p.tuitionCurrency && /^[A-Z]{3}$/.test(p.tuitionCurrency)
      ? { price: p.tuitionAmount, currency: p.tuitionCurrency }
      : p.tuitionPerYearUsd !== null
        ? { price: p.tuitionPerYearUsd, currency: 'USD' }
        : null;
  if (!official) return undefined;
  return {
    '@type': 'Offer',
    category: 'Tuition',
    priceSpecification: {
      '@type': 'UnitPriceSpecification',
      price: official.price,
      priceCurrency: official.currency,
      unitText: 'year',
    },
  };
}

/** In English, as schema.org consumers expect; the page itself says it in the page language. */
const LEVEL_NAME: Record<ProgramLevel, string> = {
  bachelor: "Bachelor's",
  foundation: 'Foundation year',
  language: 'Language year',
};

export function programLd(p: ProgramLdFacts): JsonLd {
  const provider = p.provider;
  return compact({
    '@context': 'https://schema.org',
    '@type': 'EducationalOccupationalProgram',
    '@id': `${p.url}#program`,
    name: p.name,
    url: p.url,
    educationalCredentialAwarded: p.level === 'bachelor' ? "Bachelor's degree" : undefined,
    educationalLevel: LEVEL_NAME[p.level],
    inLanguage: /^[a-z]{2,3}$/.test(p.languageOfStudy) ? p.languageOfStudy : undefined,
    timeToComplete: isoDuration(p.durationYears),
    applicationDeadline: isoDay(p.applicationDeadline),
    offers: tuitionOffer(p),
    provider: {
      '@type': provider.type === 'university' ? 'CollegeOrUniversity' : 'EducationalOrganization',
      '@id': `${provider.url}#${provider.type}`,
      name: provider.name,
      url: provider.url,
      address: address(provider),
    },
    subjectOf: sourceRef(p.sourceUrl),
    dateModified: isoDay(p.lastChecked),
  });
}

export interface ScholarshipLdFacts {
  url: string;
  name: string;
  provider: string;
  sourceUrl: string | null;
  lastChecked: string;
}

/** A scholarship as a schema.org MonetaryGrant from its provider. */
export function scholarshipLd(s: ScholarshipLdFacts): JsonLd {
  return compact({
    '@context': 'https://schema.org',
    '@type': 'MonetaryGrant',
    '@id': `${s.url}#scholarship`,
    name: s.name,
    url: s.url,
    funder: s.provider ? { '@type': 'Organization', name: s.provider } : undefined,
    subjectOf: sourceRef(s.sourceUrl),
    dateModified: isoDay(s.lastChecked),
  });
}

// ---------------------------------------------------------------------------
// Meta descriptions
// ---------------------------------------------------------------------------

/** Search engines show about 155–160 characters; longer text is cut at a word. */
export const DESCRIPTION_MAX = 160;

export function clip(text: string, max = DESCRIPTION_MAX): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, '')}…`;
}

const sentences = (parts: (string | null | undefined | false)[]) =>
  parts
    .filter((part): part is string => typeof part === 'string' && part.length > 0)
    .map((part) => part.replace(/[.\s]+$/, ''))
    .join('. ')
    .concat('.');

export interface UniversityDescription {
  name: string;
  place: string;
  ministryStatus: MinistryStatus;
  /** "$4,000 – $9,000", or null when no tuition is confirmed. */
  cost: string | null;
}

export function universityDescription(t: Translate, u: UniversityDescription): string {
  return clip(
    sentences([
      `${u.name}, ${u.place}`,
      // "Ministry-approved" says it alone; "Not checked yet" needs its label.
      u.ministryStatus === 'approved'
        ? ministryLabel(t, u.ministryStatus)
        : `${t('summary.ministry')}: ${ministryLabel(t, u.ministryStatus)}`,
      u.cost ? `${t('summary.cost')}: ${u.cost}` : t('common.costNotConfirmed'),
      t('seo.university.about'),
    ]),
  );
}

export interface ProgramDescription {
  name: string;
  provider: string;
  place: string;
  level: ProgramLevel;
  durationYears: number;
  languageOfStudy: string;
  /** "RM 30,000 / year", or null when not confirmed. */
  tuition: string | null;
}

export function programDescription(t: Translate, lang: Lang, p: ProgramDescription): string {
  return clip(
    sentences([
      `${p.name}, ${p.provider} (${p.place})`,
      `${levelLabel(t, p.level)}, ${yearsText(t, p.durationYears)}, ${t('summary.taughtIn')}: ${languageName(lang, p.languageOfStudy)}`,
      p.tuition ? `${t('summary.tuition')}: ${p.tuition}` : t('common.costNotConfirmed'),
    ]),
  );
}

export interface ScholarshipDescription {
  name: string;
  provider: string;
  country: string;
  coverage: Coverage;
  /** deadlineText() output, without days left (a description shouldn't change daily). */
  deadline: string;
}

export function scholarshipDescription(t: Translate, s: ScholarshipDescription): string {
  return clip(
    sentences([
      `${s.name}, ${t('scholarship.by', { provider: s.provider })}, ${s.country}`,
      t(`coverage.${s.coverage}`),
      `${t('summary.deadline')}: ${s.deadline}`,
      t('seo.scholarship.about'),
    ]),
  );
}

export function collegeDescription(t: Translate, c: { name: string; place: string }): string {
  return clip(sentences([`${c.name}, ${c.place}`, t('seo.college.about')]));
}
