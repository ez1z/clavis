/**
 * The answer card, the loading bars and the notices. Loaded on the first tap
 * (a dynamic import in AiReview.tsx), so the page itself does not carry its
 * styles or code.
 */
import '../styles/ai-answer.css';
import { noticeFor } from '../lib/ai/view';

export interface Answer {
  summary: string;
  points: string[];
  warnings: string[];
  next: string[];
}
export type Mode = 'match_review' | 'record_fit' | 'record_summary' | 'tracker_next';

export interface ResultStrings {
  tag: string;
  titles: Partial<Record<Mode, string>>;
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
  /** "AI reviews left today: {n}". */
  left: string;
}

export type ResultState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'answer'; answer: Answer; mode: Mode; left?: number | undefined }
  | { kind: 'error'; error: string };

export default function AiResult({
  state,
  s,
  onAgain,
}: {
  state: ResultState;
  s: ResultStrings;
  onAgain: () => void;
}) {
  return (
    <>
      {state.kind === 'loading' && (
        <div class="ai-card ai-loading" role="status" aria-busy="true">
          <p class="ai-loading__label">{s.loading}</p>
          <span class="ai-loading__bar" aria-hidden="true" />
          <span class="ai-loading__bar ai-loading__bar--short" aria-hidden="true" />
        </div>
      )}
      {state.kind === 'answer' && (
        <Card answer={state.answer} mode={state.mode} left={state.left} s={s} />
      )}
      {state.kind === 'error' && <Notice kind={noticeFor(state.error)} s={s} onAgain={onAgain} />}
    </>
  );
}

/** The same markup as AiAnswer.astro. */
function Card({
  answer,
  mode,
  left,
  s,
}: {
  answer: Answer;
  mode: Mode;
  left?: number | undefined;
  s: ResultStrings;
}) {
  return (
    <section class="ai-card">
      <div class="ai-card__head">
        <h2 class="ai-card__title">{s.titles[mode] ?? ''}</h2>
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
      {left !== undefined && <p class="ai-card__left">{s.left.replace('{n}', String(left))}</p>}
    </section>
  );
}

function Notice({
  kind,
  s,
  onAgain,
}: {
  kind: 'limit' | 'off' | 'error';
  s: ResultStrings;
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
      <button type="button" class="button button-secondary ai-trigger" onClick={onAgain}>
        {s.again}
      </button>
    </div>
  );
}
