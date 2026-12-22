/**
 * The query of the Check a university page (/[lang]/check): search words,
 * country and page. Pure, so the page cache (cache.ts) can share it.
 */

export const CHECK_PAGE_SIZE = 50;
const MAX_PAGE = 200;

export interface CheckQuery {
  q: string | null;
  /** ISO alpha-2 (or 'XN'), upper case. */
  country: string | null;
  page: number;
}

/** Reads ?q=, ?country= and ?page= the way the page uses them. */
export function parseCheckQuery(params: URLSearchParams): CheckQuery {
  const rawQ = (params.get('q') ?? '').trim().slice(0, 100);
  const rawCountry = (params.get('country') ?? '').trim().toUpperCase();
  const rawPage = Number(params.get('page') ?? '1');
  return {
    q: /[\p{L}\p{N}]/u.test(rawQ) ? rawQ : null,
    country: /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : null,
    page: Number.isInteger(rawPage) && rawPage > 1 && rawPage <= MAX_PAGE ? rawPage : 1,
  };
}

/** The query string in a fixed order: the cache key and the page links. */
export function serializeCheckQuery(query: CheckQuery): string {
  const out = new URLSearchParams();
  if (query.q) out.set('q', query.q);
  if (query.country) out.set('country', query.country);
  if (query.page > 1) out.set('page', String(query.page));
  return out.toString();
}
