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
const NUMBER = /[1-9]\d{0,2}(?:[ ,.\u00a0\u202f]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g;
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
  const integerPart = decimals ? token.slice(0, -decimals.length) : token;
  if (SPACE.test(integerPart)) out.push(integerPart.split(SPACE).map((n) => key(Number(n))));
  return out;
}

/** Every number the facts contain (the data version is bookkeeping, not a fact). */
export function factNumbers(factsJson: string): Set<string> {
  let text = factsJson;
  try {
    const parsed: unknown = JSON.parse(factsJson);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      text = JSON.stringify({ ...(parsed as Record<string, unknown>), data_version: undefined });
    }
  } catch {
    // Not JSON: take its text as it is.
  }
  const set = new Set<string>();
  for (const token of text.matchAll(NUMBER)) {
    for (const reading of readings(token[0])) for (const n of reading) set.add(n);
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
