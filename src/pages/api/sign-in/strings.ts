import type { APIRoute } from 'astro';
import { getTranslations, isLang } from '../../../i18n';

export const prerender = false;

/**
 * `GET /api/sign-in/strings?lang=tk` → the words of the sign-in sheet, except
 * the line that says why (that one depends on the action and stays in the
 * page). The sheet fetches them when it opens, so record pages do not carry
 * them (the page HTML has to stay small). Static text: cacheable.
 */
export const GET: APIRoute = ({ url }) => {
  const lang = url.searchParams.get('lang');
  if (!isLang(lang)) return Response.json({ error: 'invalid' }, { status: 400 });
  const t = getTranslations(lang);
  return Response.json(
    {
      title: t('signIn.title'),
      telegram: t('signIn.telegram'),
      email: t('signIn.email'),
      google: t('signIn.google'),
      or: t('signIn.or'),
      emailLabel: t('signIn.emailLabel'),
      codeLabel: t('signIn.codeLabel'),
      codeSent: t('signIn.codeSent', { email: '{email}' }),
      verify: t('signIn.verify'),
      resend: t('signIn.resend'),
      otherEmail: t('signIn.otherEmail'),
      close: t('signIn.close'),
      privacy: t('signIn.privacy'),
      privacyLink: t('footer.privacy'),
      termsLink: t('footer.terms'),
      errorEmail: t('signIn.error.email'),
      errorCode: t('signIn.error.code'),
      errorRate: t('signIn.error.rate'),
      errorGeneric: t('signIn.error.generic'),
    },
    { headers: { 'Cache-Control': 'public, max-age=3600' } },
  );
};
