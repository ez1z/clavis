/**
 * TOEFL iBT and Duolingo English Test scores as IELTS bands, from the test
 * makers' published comparison tables (checked 2026-12-15). Used only to
 * compare a student's TOEFL or Duolingo score with an IELTS-only minimum.
 * Rows read "from this score up"; a table's lowest row ("0–4") becomes 0 so
 * a low score never counts as meeting a minimum.
 */

export const CONCORDANCE_SOURCES = {
  toefl: 'https://www.in.ets.org/toefl/score-users/ibt/compare-scores.html',
  duolingo:
    'https://englishtest-static.duolingo.com/media/resources/GPN%20DET%20Scoring%20Guide.pdf',
} as const;

/** [lowest score of the row, IELTS band], highest first. */
const TABLES: Record<'toefl' | 'duolingo', { range: [number, number]; rows: [number, number][] }> =
  {
    // TOEFL iBT 0–120, "Total Score Comparison Table".
    toefl: {
      range: [0, 120],
      rows: [
        [118, 9],
        [115, 8.5],
        [110, 8],
        [102, 7.5],
        [94, 7],
        [79, 6.5],
        [60, 6],
        [46, 5.5],
        [35, 5],
        [32, 4.5],
        [0, 0],
      ],
    },
    // Duolingo English Test 10–160, "Score Comparison" (160 is "8.5–9": its lower band).
    duolingo: {
      range: [10, 160],
      rows: [
        [160, 8.5],
        [150, 8],
        [140, 7.5],
        [130, 7],
        [120, 6.5],
        [105, 6],
        [95, 5.5],
        [80, 5],
        [65, 4.5],
        [10, 0],
      ],
    },
  };

export function ieltsEquivalent(test: 'toefl' | 'duolingo', score: number): number | null {
  const { range, rows } = TABLES[test];
  if (score < range[0] || score > range[1]) return null;
  return rows.find(([from]) => score >= from)?.[1] ?? null;
}
