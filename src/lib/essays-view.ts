/**
 * Essay helpers with no database or Worker imports, so the editor island can
 * use them in the browser.
 */
import type { Translate } from '../i18n/index.ts';

/**
 * Words as application forms count them: runs of non-space characters that
 * hold a letter or a digit, so a lone dash or bullet isn't a word.
 */
export function countWords(text: string): number {
  let n = 0;
  for (const token of text.split(/\s+/)) if (/[\p{L}\p{N}]/u.test(token)) n += 1;
  return n;
}

/** Words shown for an essay: the count, against the limit when there is one. */
export function wordsText(t: Translate, words: number, limit: number | null): string {
  if (limit === null) return t('essays.words', { n: words });
  const of = t('essays.wordsOfLimit', { n: words, limit });
  return words > limit ? `${of} · ${t('essays.overLimit', { n: words - limit })}` : of;
}
