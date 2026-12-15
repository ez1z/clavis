import { describe, expect, it } from 'vitest';
import en from '../../src/i18n/en.json';
import ru from '../../src/i18n/ru.json';
import tk from '../../src/i18n/tk.json';
import { getTranslations } from '../../src/i18n/index.ts';
import { REASON_CODES, type Warning } from '../../src/lib/match/score.ts';
import { reasonLabel, warningLabel } from '../../src/lib/view.ts';

const WARNINGS: Warning[] = [
  { code: 'cost_unknown' },
  { code: 'chance_unknown' },
  { code: 'needs_pre_year' },
  { code: 'deadline_soon', days: 12 },
];

describe('match labels', () => {
  it('reason and warning labels exist in every language', () => {
    const files: Record<string, Record<string, string>> = { en, ru, tk };
    for (const lang of ['en', 'ru', 'tk'] as const) {
      const t = getTranslations(lang);
      for (const code of REASON_CODES) {
        const label = reasonLabel(t, code, { language: 'en', lang });
        expect(label, `${lang} ${code}`).not.toMatch(/^match\./);
        expect(label.length).toBeGreaterThan(1);
      }
      for (const w of WARNINGS)
        expect(warningLabel(t, w), `${lang} ${w.code}`).not.toMatch(/^match\./);
      for (const key of Object.keys(en).filter((k) => k.startsWith('match.'))) {
        expect(files[lang]?.[key], `${lang} ${key}`).toBeTruthy();
      }
    }
    const t = getTranslations('en');
    expect(reasonLabel(t, 'language', { language: 'ru', lang: 'en' })).toBe('Taught in Russian');
    expect(warningLabel(t, { code: 'deadline_soon', days: 12 })).toContain('12');
  });
});
