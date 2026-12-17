import { describe, expect, it } from 'vitest';
import {
  factNumbers,
  guardNumbers,
  ITEM_MAX,
  lineIsGrounded,
  parseAnswer,
  SUMMARY_MAX,
  type Answer,
} from '../../../src/lib/ai/answer.ts';

const answer = (o: Partial<Answer> = {}): Answer => ({
  summary: 'A good fit.',
  points: [],
  warnings: [],
  next: [],
  ...o,
});

describe('parseAnswer', () => {
  it('accepts a good reply, as text or as an object', () => {
    const good = { summary: 'Short.', points: ['a'], warnings: [], next: ['b'] };
    expect(parseAnswer(JSON.stringify(good))).toEqual(good);
    expect(parseAnswer(good)).toEqual(good);
  });

  it('rejects broken replies', () => {
    expect(parseAnswer('not json')).toBeNull();
    expect(parseAnswer('{}')).toBeNull();
    expect(parseAnswer({ summary: '', points: [], warnings: [], next: [] })).toBeNull();
    expect(parseAnswer({ summary: 'x', points: [], warnings: [] })).toBeNull();
    expect(parseAnswer({ summary: 'x', points: [1], warnings: [], next: [] })).toBeNull();
  });

  it('enforces the length and count caps', () => {
    const base = { summary: 'x', points: [], warnings: [], next: [] };
    expect(parseAnswer({ ...base, summary: 'x'.repeat(SUMMARY_MAX + 1) })).toBeNull();
    expect(parseAnswer({ ...base, points: ['x'.repeat(ITEM_MAX + 1)] })).toBeNull();
    expect(parseAnswer({ ...base, points: ['a', 'b', 'c', 'd', 'e'] })).toBeNull();
    expect(parseAnswer({ ...base, warnings: ['a', 'b', 'c', 'd'] })).toBeNull();
    expect(parseAnswer({ ...base, next: ['a', 'b', 'c', 'd'] })).toBeNull();
    expect(parseAnswer({ ...base, points: ['a', 'b', 'c', 'd'] })).not.toBeNull();
  });
});

describe('number guard', () => {
  const facts = (o: Record<string, unknown>) => JSON.stringify({ data_version: 7, ...o });
  const grounded = (line: string, f: Record<string, unknown>) =>
    lineIsGrounded(line, factNumbers(facts(f)));

  it('allows numbers that are in the facts and rejects others', () => {
    expect(grounded('Total 4 years.', { total_years: 4 })).toBe(true);
    expect(grounded('Total 5 years.', { total_years: 4 })).toBe(false);
    expect(grounded('No numbers here at all.', {})).toBe(true);
  });

  it('does not let an invented thousands figure pass as small facts', () => {
    const f = { total_years: 4, open_scholarships: 0 };
    expect(grounded('About $4 000 a year.', f)).toBe(false);
    expect(grounded('About $4 000.99 a year.', f)).toBe(false);
    expect(grounded('Costs $4 000.', { cost_usd: 4000 })).toBe(true);
  });

  it('reads a day and a year side by side as two numbers', () => {
    expect(grounded('Apply by May 15 2026.', { deadline: 'May 15, 2026' })).toBe(true);
    expect(grounded('Apply by 15 2026.', { day: 15, year: 2026 })).toBe(true);
  });

  it('takes numbers from values only, never from key names', () => {
    expect(grounded('IELTS 5 is enough.', { grade_min_5: null, ielts_min: 6 })).toBe(false);
    expect(grounded('Version 7.', {})).toBe(false);
  });

  it('is strict about small numbers used as ordinals', () => {
    expect(grounded('Step 1: check the deadline.', { total_years: 4 })).toBe(false);
    expect(grounded('3 things to do.', { total_years: 4 })).toBe(false);
  });

  it('reads 6,5 and 6.5 as the same number', () => {
    expect(grounded('IELTS 6,5 is needed.', { ielts_min: 6.5 })).toBe(true);
    expect(grounded('IELTS 6.5 is needed.', { ielts_min: 6.5 })).toBe(true);
    expect(grounded('IELTS 6,0 is needed.', { ielts_min: 6 })).toBe(true);
    expect(grounded('IELTS 7,5 is needed.', { ielts_min: 6.5 })).toBe(false);
  });

  it('does not take the parts of a decimal as separate numbers', () => {
    expect(grounded('IELTS 6 is needed.', { ielts_min: 6.5 })).toBe(false);
    expect(grounded('IELTS 5 is needed.', { ielts_min: 6.5 })).toBe(false);
  });

  it('reads thousands separators of every style', () => {
    const f = { tuition: 12000 };
    expect(grounded('12000 USD', f)).toBe(true);
    expect(grounded('12 000 USD', f)).toBe(true);
    expect(grounded('12,000 USD', f)).toBe(true);
    expect(grounded('12.000 USD', f)).toBe(true);
    expect(grounded('12 000 USD', f)).toBe(true);
    expect(grounded('12 500 USD', f)).toBe(false);
    expect(grounded('12,000 USD', { tuition: 12 })).toBe(false);
    expect(grounded('1,234,567 USD', { tuition: 1234567 })).toBe(true);
    expect(grounded('1.234,5 USD', { tuition: 1234.5 })).toBe(true);
  });

  it('lets a space-separated pair be two numbers, but only when both are in the facts', () => {
    expect(grounded('Years 3 100 places', { years: 3, places: 100 })).toBe(true);
    expect(grounded('Years 3 100 places', { years: 3 })).toBe(false);
  });

  it('checks both ends of a range and every number next to a percent sign', () => {
    expect(grounded('3–4 years', { a: 3, b: 4 })).toBe(true);
    expect(grounded('3-4 years', { a: 3, b: 4 })).toBe(true);
    expect(grounded('3–5 years', { a: 3, b: 4 })).toBe(false);
    expect(grounded('9% of seats', { rate: 9 })).toBe(true);
    expect(grounded('9 % of seats', { rate: 9 })).toBe(true);
    expect(grounded('10% of seats', { rate: 9 })).toBe(false);
  });

  it('matches dates written as in the facts, ignoring leading zeros', () => {
    const f = { deadline: '2027-01-15' };
    expect(grounded('Apply by 2027-01-15.', f)).toBe(true);
    expect(grounded('Apply by 15 January 2027.', f)).toBe(true);
    expect(grounded('Apply by 1 January 2027.', f)).toBe(true);
    expect(grounded('Apply by 16 January 2027.', f)).toBe(false);
  });

  it('finds numbers in names and in lists of facts', () => {
    expect(grounded('At University 2000.', { provider: 'University 2000' })).toBe(true);
    expect(grounded('IELTS 6.5 or TOEFL 80.', { tests: [{ ielts: 6.5 }, { toefl: 80 }] })).toBe(
      true,
    );
  });

  it('does not count the data version as a fact', () => {
    expect(grounded('Version 7.', { total_years: 4 })).toBe(false);
  });

  it('works on Cyrillic and Turkmen text', () => {
    expect(grounded('Всего 4 года, IELTS 6,5.', { years: 4, ielts: 6.5 })).toBe(true);
    expect(grounded('Jemi 5 ýyl.', { years: 4 })).toBe(false);
  });

  it('drops failing items and keeps the rest', () => {
    const out = guardNumbers(
      answer({
        summary: 'Four years of study.',
        points: ['Costs 5000 USD a year.', 'Costs 6000 USD a year.'],
        warnings: ['Deadline in 20 days.', 'Cost not confirmed.'],
        next: ['Get IELTS 7.'],
      }),
      facts({ tuition: 5000, days_left: 20 }),
    );
    expect(out).toEqual({
      summary: 'Four years of study.',
      points: ['Costs 5000 USD a year.'],
      warnings: ['Deadline in 20 days.', 'Cost not confirmed.'],
      next: [],
    });
  });

  it('rejects the whole answer when the summary has a number that is not in the facts', () => {
    expect(guardNumbers(answer({ summary: 'About 3 years.' }), facts({ years: 4 }))).toBeNull();
    expect(guardNumbers(answer({ summary: 'About 4 years.' }), facts({ years: 4 }))).not.toBeNull();
  });

  it('works when the facts are not JSON', () => {
    expect(guardNumbers(answer({ summary: 'Cost 100.' }), 'cost is 100')).not.toBeNull();
  });
});
