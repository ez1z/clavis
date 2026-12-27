import type { APIRoute } from 'astro';
import { getTranslations, isLang } from '../../../i18n';
import { getUniversityPage, getUsdTmtRate } from '../../../lib/db/catalog';
import { markdownNotFound, markdownResponse, universityMarkdown } from '../../../lib/markdown';
import { getDb, today } from '../../../lib/server';

// The university page as Markdown (lib/markdown.ts); cached like the page (lib/cache.ts).
export const prerender = false;

export const GET: APIRoute = async ({ params, url }) => {
  const { lang, slug } = params;
  if (!isLang(lang) || !slug) return markdownNotFound();
  const db = getDb();
  const now = today();
  const [page, rate] = await Promise.all([
    getUniversityPage(db, slug, { lang, today: now }),
    getUsdTmtRate(db),
  ]);
  if (!page) return markdownNotFound();
  const ctx = { t: getTranslations(lang), lang, origin: url.origin, today: now, rate };
  return markdownResponse(
    universityMarkdown(ctx, page),
    lang,
    `${url.origin}/${lang}/universities/${page.university.slug}`,
  );
};
