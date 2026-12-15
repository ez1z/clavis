/**
 * AI review button and answer, on university and program pages, the match
 * results and a tracked item.
 *
 * Without JavaScript the form posts to /[lang]/ai, which shows the answer on
 * a page of its own. With JavaScript this island intercepts the submit, sends
 * the answers kept on this device (records only), shows a loading state and
 * draws the same card in place. The server renders the same markup for every
 * visitor (the page may be cached); only here, in the browser, "Summarize for
 * me" becomes "Does this fit me?" once complete answers are found.
 */
import '../styles/ai.css';
import { useEffect, useState } from 'react';
import { draftFromDevice, firstMissingStep, type Draft } from '../lib/match/draft';
import { noticeFor } from '../lib/ai/view';
import type { Lang } from '../i18n/config';
import { signInPath } from '../lib/auth/urls';
import { answersFor, fetchMe, readAnswers, readOwner } from './account-client';

interface Answer {
  summary: string;
  points: string[];
  warnings: string[];
  next: string[];
}
type Mode = 'match_review' | 'record_fit' | 'record_summary' | 'tracker_next';

export interface AiStrings {
  tag: string;
  fitButton: string;
  summaryButton: string;
  reviewButton: string;
  nextButton: string;
  reviewTitle: string;
  reviewHint: string;
  nextTitle: string;
  nextHint: string;
  titles: Record<Mode, string>;
  points: string;
  warnings: string;
  steps: string;
  loading: string;
  footer: string;
  errorTitle: string;
  errorText: string;
  limitTitle: string;
  limitText: string;
  offText: string;
  again: string;
}

export interface AiReviewProps {
  lang: string;
  kind: 'match_review' | 'record' | 'tracker_next';
  variant: 'record' | 'review' | 'next';
  target: { type: 'program' | 'university'; slug: string } | { trackerId: number } | null;
  /** This page's path, to come back to without JavaScript. */
  back: string;
  strings: AiStrings;
}

type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'answer'; answer: Answer; mode: Mode }
  | { kind: 'error'; error: string };

const HINT_COOKIE = /(?:^|;\s*)clavis_in=1(?:;|$)/;

const complete = (draft: Draft | null): draft is Draft =>
  draft !== null && firstMissingStep(draft) === null;

/**
 * The answers a record review can use: complete ones kept on this device (sent
 * with the request, and only if they are this visitor's), and whether the
 * profile has complete ones (signed in; the server reads those itself).
 */
async function findAnswers(lang: string): Promise<{ device: Draft | null; fit: boolean }> {
  const signedIn = HINT_COOKIE.test(document.cookie);
  const stored = readAnswers();
  let me = null;
  let device: Draft | null = null;
  if (stored) {
    if (readOwner()) me = await fetchMe(lang);
    const mine = answersFor(me);
    device = complete(mine) ? mine : null;
  }
  if (device) return { device, fit: true };
  if (!signedIn) return { device: null, fit: false };
  me = me ?? (await fetchMe(lang));
  const profile = me?.signedIn ? draftFromDevice(me.quiz) : null;
  return { device: null, fit: complete(profile) };
}

export default function AiReview({ lang, kind, variant, target, back, strings: s }: AiReviewProps) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [fit, setFit] = useState(false);

  useEffect(() => {
    if (kind !== 'record') return;
    let live = true;
    void findAnswers(lang).then((found) => {
      if (live) setFit(found.fit);
    });
    return () => {
      live = false;
    };
  }, [kind, lang]);

  async function write() {
    setState({ kind: 'loading' });
    try {
      const found = kind === 'record' ? await findAnswers(lang) : null;
      const response = await fetch('/api/ai/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind,
          lang,
          ...(target ? { target } : {}),
          ...(found?.device ? { answers: found.device } : {}),
        }),
      });
      const data = (await response.json()) as { answer?: Answer; mode?: Mode; error?: string };
      // Signed out meanwhile (tracker): sign in and come back, like the page without JavaScript.
      if (data.error === 'auth') {
        window.location.assign(signInPath(lang as Lang, { next: back }));
        return;
      }
      if (response.ok && data.answer && data.mode) {
        setState({ kind: 'answer', answer: data.answer, mode: data.mode });
      } else {
        setState({ kind: 'error', error: data.error ?? 'failed' });
      }
    } catch {
      setState({ kind: 'error', error: 'failed' });
    }
  }

  function onSubmit(event: Event) {
    event.preventDefault();
    if (state.kind !== 'loading') void write();
  }

  const label =
    variant === 'review'
      ? s.reviewButton
      : variant === 'next'
        ? s.nextButton
        : fit
          ? s.fitButton
          : s.summaryButton;
  const busy = state.kind === 'loading';

  const form = (
    <form
      method="post"
      action={`/${lang}/ai`}
      class={variant === 'review' ? 'ai-review__form' : 'ai-form'}
      onSubmit={onSubmit}
    >
      <input type="hidden" name="kind" value={kind} />
      {target && 'type' in target && (
        <>
          <input type="hidden" name="type" value={target.type} />
          <input type="hidden" name="slug" value={target.slug} />
        </>
      )}
      {target && 'trackerId' in target && (
        <input type="hidden" name="trackerId" value={String(target.trackerId)} />
      )}
      <input type="hidden" name="back" value={back} />
      <button type="submit" class="ai-trigger" aria-busy={busy || undefined}>
        {label}
        {variant === 'record' && <span class="ai-tag">{s.tag}</span>}
      </button>
    </form>
  );

  const result = (
    <div class="ai-result" aria-live="polite">
      {state.kind === 'loading' && (
        <div class="ai-card ai-loading" role="status" aria-busy="true">
          <p class="ai-loading__label">{s.loading}</p>
          <span class="ai-loading__bar" aria-hidden="true" />
          <span class="ai-loading__bar ai-loading__bar--short" aria-hidden="true" />
        </div>
      )}
      {state.kind === 'answer' && <Card answer={state.answer} mode={state.mode} s={s} />}
      {state.kind === 'error' && (
        <Notice kind={noticeFor(state.error)} s={s} onAgain={() => void write()} />
      )}
    </div>
  );

  if (variant === 'review') {
    return (
      <section class="ai-review" aria-labelledby="ai-review-title">
        <div class="ai-review__bar">
          <div class="ai-review__copy">
            <h2 id="ai-review-title" class="ai-review__title">
              {s.reviewTitle} <span class="ai-tag">{s.tag}</span>
            </h2>
            <p class="ai-review__hint">{s.reviewHint}</p>
          </div>
          {form}
        </div>
        {result}
      </section>
    );
  }
  if (variant === 'next') {
    return (
      <section class="ai-next" aria-labelledby="ai-next-title">
        <div class="ai-next__head">
          <h2 id="ai-next-title" class="ai-next__title">
            {s.nextTitle}
          </h2>
          <span class="ai-tag">{s.tag}</span>
        </div>
        <p class="ai-next__hint">{s.nextHint}</p>
        {form}
        {result}
      </section>
    );
  }
  return (
    <>
      {form}
      {result}
    </>
  );
}

/** The same markup as AiAnswer.astro. */
function Card({ answer, mode, s }: { answer: Answer; mode: Mode; s: AiStrings }) {
  return (
    <section class="ai-card">
      <div class="ai-card__head">
        <h2 class="ai-card__title">{s.titles[mode]}</h2>
        <span class="ai-tag">{s.tag}</span>
      </div>
      <p class="ai-card__summary">{answer.summary}</p>
      {answer.points.length > 0 && (
        <>
          <h3 class="ai-card__label">{s.points}</h3>
          <ul class="ai-card__list ai-card__list--points">
            {answer.points.map((line) => (
              <li>{line}</li>
            ))}
          </ul>
        </>
      )}
      {answer.warnings.length > 0 && (
        <>
          <h3 class="ai-card__label">{s.warnings}</h3>
          <ul class="ai-card__list ai-card__list--warnings">
            {answer.warnings.map((line) => (
              <li>{line}</li>
            ))}
          </ul>
        </>
      )}
      {answer.next.length > 0 && (
        <>
          <h3 class="ai-card__label">{s.steps}</h3>
          <ol class="ai-card__list ai-card__list--steps">
            {answer.next.map((line) => (
              <li>{line}</li>
            ))}
          </ol>
        </>
      )}
      <p class="ai-card__foot">{s.footer}</p>
    </section>
  );
}

function Notice({
  kind,
  s,
  onAgain,
}: {
  kind: 'limit' | 'off' | 'error';
  s: AiStrings;
  onAgain: () => void;
}) {
  if (kind === 'limit') {
    return (
      <div class="ai-notice ai-notice--limit" role="status">
        <p class="ai-notice__title">{s.limitTitle}</p>
        <p class="ai-notice__text">{s.limitText}</p>
      </div>
    );
  }
  if (kind === 'off') {
    return (
      <div class="ai-notice ai-notice--limit" role="status">
        <p class="ai-notice__text">{s.offText}</p>
      </div>
    );
  }
  return (
    <div class="ai-notice ai-notice--error" role="alert">
      <p class="ai-notice__title">{s.errorTitle}</p>
      <p class="ai-notice__text">{s.errorText}</p>
      <button type="button" class="ai-trigger" onClick={onAgain}>
        {s.again}
      </button>
    </div>
  );
}
