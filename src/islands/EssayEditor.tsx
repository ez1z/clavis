/**
 * The live word count under the essay box, and a note (plus the browser's
 * "leave page?" question) while there are changes that aren't saved. Without
 * JavaScript the count shows as it was when the page was made. The textarea
 * and its form are plain HTML on the page: this only listens to them.
 */
import { useEffect, useState } from 'react';
import { countWords } from '../lib/essays-view';

export interface EssayEditorProps {
  lang: string;
  /** The essay textarea's id. */
  target: string;
  words: number;
  limit: number | null;
  /** Templates with {n} and {limit}, already in the page language. */
  strings: { count: string; countOfLimit: string; over: string; unsaved: string };
}

const NBSP = String.fromCharCode(0xa0);

function formatCount(lang: string, n: number): string {
  if (lang === 'tk') return new Intl.NumberFormat('en-US').format(n).replaceAll(',', NBSP);
  return new Intl.NumberFormat(lang).format(n);
}

export default function EssayEditor(props: EssayEditorProps) {
  const { lang, target, limit, strings } = props;
  const [words, setWords] = useState(props.words);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const box = document.getElementById(target);
    if (!(box instanceof HTMLTextAreaElement)) return undefined;
    // The text as saved (what the server put in the box), not what may have been
    // typed before this island woke up.
    const start = box.defaultValue;
    const onInput = () => {
      setWords(countWords(box.value));
      setDirty(box.value !== start);
    };
    onInput();
    // Any of the form's own buttons saves the text, so leaving through them is fine.
    let submitting = false;
    const onSubmit = () => {
      submitting = true;
    };
    const onLeave = (event: BeforeUnloadEvent) => {
      if (submitting || box.value === start) return;
      event.preventDefault();
    };
    box.addEventListener('input', onInput);
    box.form?.addEventListener('submit', onSubmit);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      box.removeEventListener('input', onInput);
      box.form?.removeEventListener('submit', onSubmit);
      window.removeEventListener('beforeunload', onLeave);
    };
  }, [target]);

  const over = limit !== null && words > limit;
  const count = (limit === null ? strings.count : strings.countOfLimit)
    .replace('{n}', formatCount(lang, words))
    .replace('{limit}', limit === null ? '' : formatCount(lang, limit));
  return (
    <div class="essay-count">
      <p class={over ? 'essay-count__words essay-count__words--over' : 'essay-count__words'}>
        <span>{count}</span>
        {over && <span class="essay-count__over"> · {strings.over}</span>}
      </p>
      {dirty && (
        <p class="essay-count__unsaved" role="status">
          {strings.unsaved}
        </p>
      )}
    </div>
  );
}
