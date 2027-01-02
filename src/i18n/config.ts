/**
 * Language constants and pure helpers. Kept free of the message files so client
 * scripts can import it without shipping every translation to the browser.
 */

export const LANGS = ['tk', 'ru', 'en'] as const;
export type Lang = (typeof LANGS)[number];

/** Turkmen is the default for first visits. */
export const DEFAULT_LANG: Lang = 'tk';

/** Cookie that remembers the language a visitor chose with the language switch. */
export const LANG_COOKIE = 'clavis_lang';

/** Each language's name in its own language, for the language switch. */
export const LANG_NAMES: Record<Lang, string> = {
  tk: 'Türkmençe',
  ru: 'Русский',
  en: 'English',
};

export function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && (LANGS as readonly string[]).includes(value);
}

/** The saved language if it is valid, else Turkmen. */
export function resolveLang(saved: string | undefined | null): Lang {
  return isLang(saved) ? saved : DEFAULT_LANG;
}

/**
 * Splits a pathname into its language prefix and the rest.
 * `/ru/search` -> { lang: 'ru', rest: '/search' }; `/about` -> { lang: null, rest: '/about' }.
 */
export function splitLangPath(pathname: string): { lang: Lang | null; rest: string } {
  const match = /^\/([a-z]{2})(?=\/|$)(.*)$/.exec(pathname);
  if (match && isLang(match[1])) {
    const rest = match[2] ?? '';
    return { lang: match[1], rest: rest === '/' ? '' : rest };
  }
  return { lang: null, rest: pathname === '/' ? '' : pathname };
}

/**
 * The address a page is linked at. Prerendered pages are built as files
 * (astro.config.mjs `build.format: 'file'`), so while they render their pathname is
 * `/en/about.html`; they are served and linked at `/en/about`.
 */
export function pagePath(pathname: string): string {
  return pathname.endsWith('.html') ? pathname.slice(0, -'.html'.length) : pathname;
}

/** The same page in another language: `/ru/search` -> `/tk/search`. */
export function localizePath(pathname: string, lang: Lang): string {
  return `/${lang}${splitLangPath(pathname).rest}`;
}

/** First path segments that never get a language prefix (assets, API, files, admin). */
const UNPREFIXED = new Set(['api', 'admin', 'files', '_astro', '_image', '_server-islands']);

/**
 * Where a page address without a language goes: `/scholarships?q=1` -> `/ru/scholarships?q=1`
 * for a visitor who saved Russian, else Turkmen. Null when the address already has a
 * language, is a missing file, or belongs to assets, the API, files or admin; those
 * stay a plain 404.
 */
export function langRedirectPath(url: URL, saved: string | undefined | null): string | null {
  const { lang, rest } = splitLangPath(url.pathname);
  if (lang !== null || rest === '') return null;
  const parts = rest.split('/');
  if (UNPREFIXED.has(parts[1] ?? '')) return null;
  // A missing file (/images/x.png) stays a 404; Markdown views (.md) have a language.
  const last = parts.at(-1) ?? '';
  if (last.includes('.') && !last.endsWith('.md')) return null;
  return `/${resolveLang(saved)}${rest}${url.search}`;
}
