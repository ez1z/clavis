import { describe, expect, it } from 'vitest';
import { CONCORDANCE_SOURCES, ieltsEquivalent } from '../../../src/lib/match/concordance.ts';

describe('IELTS equivalents', () => {
  it('TOEFL iBT follows the ETS comparison table', () => {
    expect(ieltsEquivalent('toefl', 120)).toBe(9);
    expect(ieltsEquivalent('toefl', 118)).toBe(9);
    expect(ieltsEquivalent('toefl', 117)).toBe(8.5);
    expect(ieltsEquivalent('toefl', 94)).toBe(7);
    expect(ieltsEquivalent('toefl', 93)).toBe(6.5);
    expect(ieltsEquivalent('toefl', 79)).toBe(6.5);
    expect(ieltsEquivalent('toefl', 78)).toBe(6);
    expect(ieltsEquivalent('toefl', 32)).toBe(4.5);
    // "0–4" on the table: its lowest band, so a low score never meets a minimum.
    expect(ieltsEquivalent('toefl', 31)).toBe(0);
    expect(ieltsEquivalent('toefl', 0)).toBe(0);
  });

  it("Duolingo follows Duolingo's comparison table", () => {
    expect(ieltsEquivalent('duolingo', 160)).toBe(8.5);
    expect(ieltsEquivalent('duolingo', 155)).toBe(8);
    expect(ieltsEquivalent('duolingo', 145)).toBe(7.5);
    expect(ieltsEquivalent('duolingo', 130)).toBe(7);
    expect(ieltsEquivalent('duolingo', 125)).toBe(6.5);
    expect(ieltsEquivalent('duolingo', 105)).toBe(6);
    expect(ieltsEquivalent('duolingo', 100)).toBe(5.5);
    expect(ieltsEquivalent('duolingo', 80)).toBe(5);
    expect(ieltsEquivalent('duolingo', 65)).toBe(4.5);
    expect(ieltsEquivalent('duolingo', 60)).toBe(0);
    expect(ieltsEquivalent('duolingo', 10)).toBe(0);
  });

  it('out of range is null', () => {
    expect(ieltsEquivalent('toefl', 121)).toBeNull();
    expect(ieltsEquivalent('toefl', -1)).toBeNull();
    expect(ieltsEquivalent('duolingo', 5)).toBeNull();
    expect(ieltsEquivalent('duolingo', 165)).toBeNull();
    expect(CONCORDANCE_SOURCES.toefl).toMatch(/^https:\/\/[^/]*ets\.org\//);
    expect(CONCORDANCE_SOURCES.duolingo).toMatch(/^https:\/\/[^/]*duolingo\.com\//);
  });
});
