/**
 * /sitemap.xml: every public page in the three languages, each entry listing
 * its other-language versions (hreflang), like the <link rel="alternate">
 * tags in BaseLayout. Only published records; account, sign-in, share,
 * forms and admin pages stay out (they are noindex too).
 */
import { DEFAULT_LANG, LANGS } from '../i18n/config.ts';
import { TEST_CODES, TOPIC_SLUGS } from './db/values.ts';

export interface SitemapEntry {
  /** Path without the language, e.g. `/universities/demo-university-1`; '' is home. */
  path: string;
  /** YYYY-MM-DD: the day the facts were last checked. */
  lastmod?: string | undefined;
}

/** Pages that aren't records. */
export const STATIC_PATHS = [
  '',
  '/search',
  '/scholarships',
  '/check',
  '/discussions',
  '/about',
  '/how-we-check',
  '/privacy',
  '/terms',
  '/contact',
  '/community-rules',
  '/tests',
  ...TEST_CODES.map((code) => `/tests/${code}`),
  ...TOPIC_SLUGS.map((slug) => `/discussions/${slug}`),
];

/**
 * Published records, the same ones their pages show. Each query walks an index
 * that starts with `published` (`*_published_*_idx`); a program also needs its
 * university or college published (queries.ts programVisible).
 */
const RECORDS = [
  ['universities', 'SELECT slug, last_checked FROM universities WHERE published = 1'],
  [
    'programs',
    `SELECT p.slug, p.last_checked FROM programs p
     LEFT JOIN universities u ON u.id = p.university_id
     LEFT JOIN pathway_colleges c ON c.id = p.college_id
     WHERE p.published = 1 AND coalesce(u.published, c.published) = 1`,
  ],
  ['colleges', 'SELECT slug, last_checked FROM pathway_colleges WHERE published = 1'],
  ['scholarships', 'SELECT slug, last_checked FROM scholarships WHERE published = 1'],
] as const;

export async function loadSitemapEntries(d1: D1Database): Promise<SitemapEntry[]> {
  const results = await d1.batch<{ slug: string; last_checked: string }>(
    RECORDS.map(([, query]) => d1.prepare(`${query} ORDER BY 1`)),
  );
  const records = RECORDS.flatMap(([section], i) =>
    (results[i]?.results ?? []).map((r) => ({
      path: `/${section}/${r.slug}`,
      lastmod: r.last_checked,
    })),
  );
  return [...STATIC_PATHS.map((path) => ({ path })), ...records];
}

const xml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function sitemapXml(site: string, entries: SitemapEntry[]): string {
  const base = site.replace(/\/$/, '');
  const href = (lang: string, path: string) => xml(`${base}/${lang}${path}`);
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
  ];
  for (const { path, lastmod } of entries) {
    const alternates = [
      ...LANGS.map(
        (code) => `<xhtml:link rel="alternate" hreflang="${code}" href="${href(code, path)}"/>`,
      ),
      `<xhtml:link rel="alternate" hreflang="x-default" href="${href(DEFAULT_LANG, path)}"/>`,
    ].join('');
    const modified =
      lastmod && /^\d{4}-\d{2}-\d{2}$/.test(lastmod) ? `<lastmod>${lastmod}</lastmod>` : '';
    for (const lang of LANGS) {
      out.push(`<url><loc>${href(lang, path)}</loc>${modified}${alternates}</url>`);
    }
  }
  out.push('</urlset>');
  return `${out.join('\n')}\n`;
}

/**
 * AI crawlers and assistants named in robots.txt, so each sees it is welcome.
 * They share the one group of rules with `*` (RFC 9309 lets a group name
 * several agents), so no bot gets other rules by being named.
 */
export const AI_AGENTS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
  'Perplexity-User',
  'Google-Extended',
  'Applebot-Extended',
  'CCBot',
  'Amazonbot',
  'meta-externalagent',
  'MistralAI-User',
  'DuckAssistBot',
] as const;

export function robotsTxt(site: string): string {
  const base = site.replace(/\/$/, '');
  return [
    '# Clavis: Ministry-approved universities, programmes and scholarships abroad',
    '# for students from Turkmenistan. Search engines and AI assistants are welcome.',
    `# A guide for AI assistants: ${base}/llms.txt`,
    '',
    'User-agent: *',
    ...AI_AGENTS.map((agent) => `User-agent: ${agent}`),
    // Private and per-visitor pages; they are also noindex.
    'Disallow: /admin',
    'Disallow: /api/',
    ...LANGS.flatMap((lang) => [
      `Disallow: /${lang}/my`,
      `Disallow: /${lang}/share/`,
      `Disallow: /${lang}/sign-in`,
      // Forms and pages made for one visitor's answers (noindex too).
      `Disallow: /${lang}/report`,
      // `$` and `?` so the public list at /requests stays open.
      `Disallow: /${lang}/request$`,
      `Disallow: /${lang}/request?`,
      `Disallow: /${lang}/requests/mine`,
      `Disallow: /${lang}/compare`,
      `Disallow: /${lang}/match`,
      `Disallow: /${lang}/ai`,
      `Disallow: /${lang}/discussions/ask`,
      // Every filter combination is its own address: endless for a crawler, and
      // each one a database read. The records themselves are in the sitemap.
      `Disallow: /${lang}/search?`,
      `Disallow: /${lang}/scholarships?`,
      `Disallow: /${lang}/check?`,
    ]),
    '',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n');
}
