/**
 * What an AI review looks like once it is ours: a Zod-checked shape with length
 * caps, then the number guard. Gemini's text is never trusted: every number in
 * a line must come from the facts we sent, or the line is dropped.
 */
import { z } from 'zod';

export const SUMMARY_MAX = 600;
export const ITEM_MAX = 220;
export const POINTS_MAX = 4;
export const WARNINGS_MAX = 3;
export const NEXT_MAX = 3;

const item = z.string().trim().min(1).max(ITEM_MAX);

export const answerSchema = z.object({
  summary: z.string().trim().min(1).max(SUMMARY_MAX),
  points: z.array(item).max(POINTS_MAX),
  warnings: z.array(item).max(WARNINGS_MAX),
  next: z.array(item).max(NEXT_MAX),
});
export type Answer = z.infer<typeof answerSchema>;

/** The reply text from Gemini (or a saved body) as an Answer, or null when it is not valid. */
export function parseAnswer(raw: unknown): Answer | null {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const parsed = answerSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// ---------------------------------------------------------------------------
// Number guard
// ---------------------------------------------------------------------------

/**
 * A number as written: digits, with a space, comma or dot between groups of
 * three ("12 000", "12,000", "12.000") or before decimals ("6,5", "6.5").
 */
// (?!\d) keeps "15 2026" from reading as "15 202" and "6".
const NUMBER = /[1-9]\d{0,2}(?:[ ,.\u00a0\u202f]\d{3})+(?!\d)(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g;
const SPACE = /[ \u00a0\u202f]/;
const GROUPED = /^([1-9]\d{0,2})((?:[ ,.\u00a0\u202f]\d{3})+)([.,]\d+)?$/;

const key = (n: number) => String(n);

/**
 * Each way a written number can be read, as the numbers that reading needs.
 * "12,000" is twelve thousand, never twelve; "6,5" is six and a half; "3 100"
 * may be one number or two.
 */
function readings(token: string): string[][] {
  const grouped = GROUPED.exec(token);
  if (!grouped) return [[key(Number(token.replace(',', '.')))]];
  const [, lead, groups, decimals] = grouped;
  const whole = lead + (groups ?? '').replace(/[ ,.\u00a0\u202f]/g, '');
  const out = [[key(Number(decimals ? `${whole}.${decimals.slice(1)}` : whole))]];
  // Two numbers side by side never have decimals or a part starting with 0:
  // "4 000" is only four thousand, so an invented cost can't pass as "4" and "0".
  if (!decimals && SPACE.test(token)) {
    const parts = token.split(SPACE);
    if (!parts.some((n) => n.startsWith('0'))) out.push(parts.map((n) => key(Number(n))));
  }
  return out;
}

/**
 * Every number in the facts' values. Keys are skipped ("grade_min_5" is not a
 * fact), and so is the data version (bookkeeping).
 */
export function factNumbers(factsJson: string): Set<string> {
  const set = new Set<string>();
  const addText = (text: string) => {
    for (const token of text.matchAll(NUMBER)) {
      for (const reading of readings(token[0])) for (const n of reading) set.add(n);
    }
  };
  const walk = (value: unknown): void => {
    if (typeof value === 'number') set.add(key(value));
    else if (typeof value === 'string') addText(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) if (k !== 'data_version') walk(v);
    }
  };
  try {
    walk(JSON.parse(factsJson));
  } catch {
    addText(factsJson);
  }
  return set;
}

/** Whether every number written in the line can be read as numbers the facts contain. */
export function lineIsGrounded(line: string, facts: Set<string>): boolean {
  return [...line.matchAll(NUMBER)].every((token) =>
    readings(token[0]).some((reading) => reading.every((n) => facts.has(n))),
  );
}

/**
 * Drops each point, warning and next step that has a number the facts do not
 * contain. A summary that fails rejects the whole answer (null).
 */
export function guardNumbers(answer: Answer, factsJson: string): Answer | null {
  const facts = factNumbers(factsJson);
  if (!lineIsGrounded(answer.summary, facts)) return null;
  const keep = (lines: string[]) => lines.filter((line) => lineIsGrounded(line, facts));
  return {
    summary: answer.summary,
    points: keep(answer.points),
    warnings: keep(answer.warnings),
    next: keep(answer.next),
  };
}
