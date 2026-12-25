import type { APIRoute } from 'astro';
import { getTranslations, isLang } from '../../../i18n';

export const prerender = false;

/**
 * `GET /api/ai/strings?lang=tk` → the words for the AI answer card, loading
 * bars and notices. The AiReview island fetches them on the first tap, so the
 * page itself does not carry them (the page HTML has to stay small). Static
 * text, the same for everyone: cacheable.
 */
export const GET: APIRoute = ({ url }) => {
  const lang = url.searchParams.get('lang');
  if (!isLang(lang)) return Response.json({ error: 'invalid' }, { status: 400 });
  const t = getTranslations(lang);
  return Response.json(
    {
      tag: t('ai.tag'),
      titles: {
        match_review: t('ai.review.title'),
        record_fit: t('ai.fit.title'),
        record_summary: t('ai.summary.title'),
        tracker_next: t('ai.next.title'),
      },
      points: t('ai.points'),
      warnings: t('ai.warnings'),
      steps: t('ai.steps'),
      loading: t('ai.loading'),
      footer: t('ai.footer'),
      errorTitle: t('ai.error.title'),
      errorText: t('ai.error.text'),
      limitTitle: t('ai.limit.title'),
      limitText: t('ai.limit.text'),
      offText: t('ai.off.text'),
      again: t('ai.again'),
      left: t('ai.left'),
    },
    { headers: { 'Cache-Control': 'public, max-age=3600' } },
  );
};
