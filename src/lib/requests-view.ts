/**
 * Words and paths for request pages, shared by the form, the board, the
 * request page and My requests.
 */
import type { Translate } from '../i18n/index.ts';
import type { Lang } from '../i18n/config.ts';
import type { RequestStatus } from './db/values.ts';
import { REQUESTS_PER_DAY } from './requests.ts';

export function requestPath(lang: Lang, id: number): string {
  return `/${lang}/requests/${id}`;
}

/** The message for an `?error=` code on a request page, or null. */
export function requestError(t: Translate, code: string | null): string | null {
  switch (code) {
    case null:
    case '':
      return null;
    case 'daily':
      return t('requests.error.daily', { n: REQUESTS_PER_DAY });
    case 'rate':
      return t('requests.error.rate');
    case 'title':
      return t('requests.error.title');
    case 'long':
      return t('requests.error.long');
    case 'url':
      return t('requests.error.url');
    case 'target':
      return t('requests.error.target');
    case 'own':
      return t('requests.error.own');
    case 'notFound':
      return t('requests.error.notFound');
    default:
      return t('requests.error.invalid');
  }
}

/** Badge look for a status: done stands out, the rest are plain. */
export function statusBadgeClass(status: RequestStatus): string {
  return status === 'done' ? 'badge' : 'badge badge-plain';
}
