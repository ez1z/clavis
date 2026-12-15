/** Small view helpers shared by the answer card and the no-JavaScript page. */
import type { MessageKey } from '../../i18n/index.ts';
import type { AiError } from './request.ts';
import type { AiKind } from './prompts.ts';

/** The card's title for what was written. */
export function answerTitleKey(mode: AiKind): MessageKey {
  switch (mode) {
    case 'record_fit':
      return 'ai.fit.title';
    case 'match_review':
      return 'ai.review.title';
    case 'tracker_next':
      return 'ai.next.title';
    default:
      return 'ai.summary.title';
  }
}

/** Which notice an error shows: the daily limit, AI off, or the general "couldn't write this". */
export function noticeFor(error: AiError | string): 'limit' | 'off' | 'error' {
  return error === 'limit' ? 'limit' : error === 'off' ? 'off' : 'error';
}
