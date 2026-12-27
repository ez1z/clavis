import type { APIRoute } from 'astro';
import { getTranslations, isLang } from '../../../i18n';
import { getUsdTmtRate } from '../../../lib/db/catalog';
import { getScholarshipWithPrograms } from '../../../lib/db/queries';
import { markdownNotFound, markdownResponse, scholarshipMarkdown } from '../../../lib/markdown';
import { getDb, today } from '../../../lib/server';

// The scholarship page as Markdown (lib/markdown.ts); cached like the page (lib/cache.ts).
export const prerender = false;

export const GET: APIRoute = async ({ params, url }) => {
  const { lang, slug } = params;
  if (!isLang(lang) || !slug) return markdownNotFound();
  const db = getDb();
  const now = today();
  const [page, rate] = await Promise.all([
    getScholarshipWithPrograms(db, slug, { lang, today: now }),
    getUsdTmtRate(db),
  ]);
  if (!page) return markdownNotFound();
  const ctx = { t: getTranslations(lang), lang, origin: url.origin, today: now, rate };
  return markdownResponse(
    scholarshipMarkdown(ctx, page),
    lang,
    `${url.origin}/${lang}/scholarships/${page.scholarship.slug}`,
  );
};
