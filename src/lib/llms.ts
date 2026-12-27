/**
 * /llms.txt (llmstxt.org): a short Markdown guide for AI assistants. It says
 * what Clavis is, how to read its facts, and links every published university
 * and scholarship to its Markdown view. Machine-facing like robots.txt, so it
 * is in English; the pages it links are in all three languages.
 *
 * Read from D1 in one batch of three indexed queries and cached like the
 * sitemap (lib/cache.ts LLMS_PATH), so crawler visits don't reach the database.
 */
import { formatUsd, TUITION_CAP_USD } from './format.ts';

export interface LlmsUniversity {
  slug: string;
  name: string;
  city: string;
  countryCode: string;
  ministryStatus: 'approved' | 'not_listed' | 'unchecked';
}

export interface LlmsScholarship {
  slug: string;
  name: string;
  provider: string;
  countryCode: string;
  coverage: 'full' | 'partial';
}

export interface LlmsData {
  /** English country names by code; a code without one is shown as the code. */
  countries: Map<string, string>;
  universities: LlmsUniversity[];
  scholarships: LlmsScholarship[];
}

export async function loadLlmsData(d1: D1Database): Promise<LlmsData> {
  const [countries, universities, scholarships] = await d1.batch([
    d1.prepare(
      `SELECT entity_id AS code, text AS name FROM translations
       WHERE entity_type = 'country' AND lang = 'en' AND field = 'name'`,
    ),
    d1.prepare(
      `SELECT slug, name, city, country_code AS countryCode, ministry_status AS ministryStatus
       FROM universities WHERE published = 1 ORDER BY name`,
    ),
    d1.prepare(
      `SELECT slug, name, provider, country_code AS countryCode, coverage
       FROM scholarships WHERE published = 1 ORDER BY name`,
    ),
  ]);
  return {
    countries: new Map(
      ((countries?.results ?? []) as { code: string; name: string }[]).map((c) => [c.code, c.name]),
    ),
    universities: (universities?.results ?? []) as LlmsUniversity[],
    scholarships: (scholarships?.results ?? []) as LlmsScholarship[],
  };
}

const MINISTRY: Record<LlmsUniversity['ministryStatus'], string> = {
  approved: 'Ministry-approved',
  not_listed: 'not on the Ministry list',
  unchecked: 'Ministry status not checked yet',
};

/** Record text inside a Markdown link label or list line. */
const md = (value: string) =>
  value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_[\]<>]/g, (c) => `\\${c}`);

export function llmsTxt(site: string, data: LlmsData): string {
  const base = site.replace(/\/$/, '');
  const country = (code: string) => data.countries.get(code) ?? code;
  const cap = formatUsd('en', TUITION_CAP_USD);

  const byCountry = new Map<string, LlmsUniversity[]>();
  for (const u of data.universities) {
    const list = byCountry.get(u.countryCode) ?? [];
    list.push(u);
    byCountry.set(u.countryCode, list);
  }
  const countryOrder = [...byCountry.keys()].sort((a, b) => country(a).localeCompare(country(b)));

  const lines = [
    '# Clavis',
    '',
    '> Clavis helps students from Turkmenistan and their parents find universities abroad that the Ministry of Education of Turkmenistan recognises, with their bachelor’s programmes, foundation and language years, and bachelor’s scholarships. Every page is in Turkmen (/tk, the default), Russian (/ru) and English (/en).',
    '',
    'How to read the facts:',
    '',
    '- Every university, programme and scholarship page names its official source and the day the facts were last checked.',
    '- A fact nobody could confirm is shown as "Not confirmed". Clavis never estimates.',
    '- "Ministry-approved" means the university is on the Ministry of Education of Turkmenistan’s list of recognised foreign universities. "Not on the Ministry list" means it was checked and is not there; a diploma from it may not be recognised in Turkmenistan.',
    `- Tuition is shown in the university’s own currency, in US dollars and in Turkmen manat at the Central Bank of Turkmenistan rate. Programmes over ${cap} a year are flagged, because only ${cap} a year can be paid at the official manat rate.`,
    '- The total years of a path (a foundation or language year plus the bachelor’s) are given as a plain fact.',
    '- Each university, programme and scholarship page also comes as plain Markdown: add `.md` to its address. The links below point at the English Markdown views; use /tk/ or /ru/ for Turkmen or Russian.',
    '',
    '## Start here',
    '',
    `- [Search programmes and universities](${base}/en/search): filters by country, field, level, cost and Ministry status`,
    `- [Bachelor’s scholarships](${base}/en/scholarships)`,
    `- [Check a university against the Ministry list](${base}/en/check)`,
    `- [How Clavis checks its facts](${base}/en/how-we-check)`,
    `- [About Clavis](${base}/en/about)`,
    `- [Sitemap](${base}/sitemap.xml): every public page in all three languages`,
    '',
    '## Universities',
  ];
  for (const code of countryOrder) {
    const list = byCountry.get(code) ?? [];
    lines.push('', `### ${md(country(code))}`, '');
    for (const u of list) {
      lines.push(
        `- [${md(u.name)}](${base}/en/universities/${encodeURIComponent(u.slug)}.md): ${md(u.city)}, ${MINISTRY[u.ministryStatus] ?? MINISTRY.unchecked}`,
      );
    }
  }
  if (data.scholarships.length > 0) {
    lines.push('', '## Scholarships', '');
    for (const s of data.scholarships) {
      lines.push(
        `- [${md(s.name)}](${base}/en/scholarships/${encodeURIComponent(s.slug)}.md): ${md(s.provider)}, ${md(country(s.countryCode))}, ${s.coverage === 'full' ? 'full' : 'partial'} cover`,
      );
    }
  }
  lines.push(
    '',
    '## Optional',
    '',
    `- [Clavis in Turkmen](${base}/tk)`,
    `- [Clavis in Russian](${base}/ru)`,
    `- [Discussions](${base}/en/discussions): questions and answers from students`,
    '',
  );
  return lines.join('\n');
}
