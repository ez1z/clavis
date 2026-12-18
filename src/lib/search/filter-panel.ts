/**
 * The search filter form (components/FilterPanel.astro): its props, and the
 * small script that makes it live once JavaScript runs. Without JavaScript it
 * is a plain GET form. With it:
 * - on phones (bottom sheet) the submit button shows a live result count;
 * - on desktop (left column) changes apply at once.
 * It used to be a Preact island; a plain script keeps the island runtime and
 * its props out of every search page's HTML.
 */

export interface FilterOption {
  value: string;
  label: string;
  checked: boolean;
  /** Shown in a lighter style after the label, e.g. "Not translated yet". */
  hint?: string;
}

export type FilterGroup =
  | {
      kind: 'checkbox' | 'radio';
      name: string;
      legend: string;
      options: FilterOption[];
    }
  | {
      kind: 'range';
      legend: string;
      min: { name: string; label: string; value: number | null };
      max: { name: string; label: string; value: number | null };
    };

export interface FilterPanelProps {
  id: string;
  action: string;
  /** JSON endpoint answering `{ label }` for a query string, e.g. "/api/search/count?kind=programs&lang=en". */
  countUrl: string;
  /** Values the form keeps but doesn't show: search text, tab, sort. */
  hidden: [name: string, value: string][];
  groups: FilterGroup[];
  applyLabel: string;
  clearLabel: string;
  clearHref: string;
}

const DESKTOP = '(min-width: 1024px)';

/** The form's values without empty fields ("Any", blank cost), so URLs stay short and canonical. */
export function formQuery(form: HTMLFormElement): URLSearchParams {
  return new URLSearchParams(
    [...new FormData(form)].filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== '',
    ),
  );
}

const isNumber = (target: EventTarget | null) =>
  target instanceof HTMLInputElement && target.type === 'number';

/** Wires one filter form; marks it `data-ready` when done (tests wait for that). */
export function wireFilterForm(form: HTMLFormElement): void {
  if (form.dataset['ready'] !== undefined) return;
  const action = form.getAttribute('action') ?? '';
  const countUrl = form.dataset['countUrl'] ?? '';
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let request: AbortController | null = null;

  const onChange = (event: Event) => {
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        if (window.matchMedia(DESKTOP).matches) {
          form.requestSubmit();
          return;
        }
        request?.abort();
        const controller = new AbortController();
        request = controller;
        fetch(`${countUrl}&${formQuery(form).toString()}`, { signal: controller.signal })
          .then((res) => (res.ok ? (res.json() as Promise<{ label?: string }>) : null))
          .then((data) => {
            if (data?.label && submit) submit.textContent = data.label;
          })
          .catch(() => {
            // Offline or aborted: keep the plain "Show results" label.
          });
      },
      isNumber(event.target) ? 600 : 150,
    );
  };

  form.addEventListener('change', onChange);
  form.addEventListener('input', (event) => {
    if (isNumber(event.target)) onChange(event);
  });
  form.addEventListener('submit', (event) => {
    // Same GET as without JavaScript, minus the empty fields.
    event.preventDefault();
    const query = formQuery(form).toString();
    window.location.assign(query ? `${action}?${query}` : action);
  });
  form.dataset['ready'] = '';
}
