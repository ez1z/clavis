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
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { draftFromDevice, firstMissingStep, type Draft } from '../lib/match/draft';
import type { Answer, Mode, ResultState, ResultStrings } from './AiResult';
import type { Lang } from '../i18n/config';
import { signInPath } from '../lib/auth/urls';
import { answersFor, fetchMe, readAnswers, readOwner } from './account-client';

export interface AiStrings {
  tag: string;
  /** Record button: fit and summary labels. */
  fitButton?: string;
  summaryButton?: string;
  /** Match review and tracker sections. */
  button?: string;
  title?: string;
  hint?: string;
  /** Shown under the button to visitors who aren't signed in: AI needs an account. */
  signIn: string;
}

export interface AiReviewProps {
  lang: string;
  variant: 'record' | 'review' | 'next';
  target: { type: 'program' | 'university'; slug: string } | { trackerId: number } | null;
  /** This page's path, to come back to without JavaScript. */
  back: string;
  strings: AiStrings;
}

type State = ResultState;
type ResultView = typeof import('./AiResult').default;

const HINT_COOKIE = /(?:^|;\s*)clavis_in=1(?:;|$)/;

const noChange = () => () => undefined;
const isGuest = () => !HINT_COOKIE.test(document.cookie);
const notGuestOnServer = () => false;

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

async function fetchWords(lang: string): Promise<ResultStrings> {
  const response = await fetch(`/api/ai/strings?lang=${encodeURIComponent(lang)}`);
  if (!response.ok) throw new Error('strings');
  return (await response.json()) as ResultStrings;
}

const KINDS = { record: 'record', review: 'match_review', next: 'tracker_next' } as const;

export default function AiReview({ lang, variant, target, back, strings: s }: AiReviewProps) {
  const kind = KINDS[variant];
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [fit, setFit] = useState(false);
  const [View, setView] = useState<ResultView | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [words, setWords] = useState<ResultStrings | null>(null);
  // Only in the browser: the page may be cached, so the server can't know who is reading.
  const guest = useSyncExternalStore(noChange, isGuest, notGuestOnServer);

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
    // The answer's code, styles and words load now, on the first tap; the button shows it is busy
    // meanwhile. If that fails, the form goes the way it does without JavaScript.
    setPending(true);
    if (!View || !words) {
      try {
        const [mod, text] = await Promise.all([import('./AiResult'), fetchWords(lang)]);
        setView(() => mod.default);
        setWords(text);
      } catch {
        setPending(false);
        formRef.current?.submit();
        return;
      }
    }
    setPending(false);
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
      const data = (await response.json()) as {
        answer?: Answer;
        mode?: Mode;
        left?: number;
        error?: string;
      };
      // Not signed in (AI is for accounts only): sign in and come back, like the page without JavaScript.
      if (data.error === 'auth') {
        window.location.assign(signInPath(lang as Lang, { next: back }));
        return;
      }
      if (response.ok && data.answer && data.mode) {
        setState({ kind: 'answer', answer: data.answer, mode: data.mode, left: data.left });
      } else {
        setState({ kind: 'error', error: data.error ?? 'failed' });
      }
    } catch {
      setState({ kind: 'error', error: 'failed' });
    }
  }

  function onSubmit(event: Event) {
    event.preventDefault();
    if (state.kind !== 'loading' && !pending) void write();
  }

  const label =
    variant === 'review'
      ? s.button
      : variant === 'next'
        ? s.button
        : fit
          ? s.fitButton
          : s.summaryButton;
  const busy = state.kind === 'loading' || pending;

  const form = (
    <form
      method="post"
      action={`/${lang}/ai`}
      class={variant === 'review' ? 'ai-review__form' : 'ai-form'}
      onSubmit={onSubmit}
      ref={formRef}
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
      <button
        type="submit"
        class="button button-secondary ai-trigger"
        aria-busy={busy || undefined}
      >
        {label}
        {variant === 'record' && <span class="ai-tag">{s.tag}</span>}
      </button>
      {guest && <p class="ai-sign-in">{s.signIn}</p>}
    </form>
  );

  const result = (
    <div class="ai-result" aria-live="polite">
      {View && words && <View state={state} s={words} onAgain={() => void write()} />}
    </div>
  );

  if (variant === 'review') {
    return (
      <section class="ai-review" aria-labelledby="ai-review-title">
        <div class="ai-review__bar">
          <div class="ai-review__copy">
            <h2 id="ai-review-title" class="ai-review__title">
              {s.title} <span class="ai-tag">{s.tag}</span>
            </h2>
            <p class="ai-review__hint">{s.hint}</p>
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
            {s.title}
          </h2>
          <span class="ai-tag">{s.tag}</span>
        </div>
        <p class="ai-next__hint">{s.hint}</p>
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
