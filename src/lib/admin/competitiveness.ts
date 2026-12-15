/**
 * The admission level on university and program forms: level, a short basis
 * ("Acceptance rate 9%"), source and date, all four or none. Rankings only
 * suggest a level; the admin chooses and saves it.
 */
import type { MessageKey } from '../../i18n/index.ts';
import { COMPETITIVENESS, type Competitiveness } from '../db/values.ts';
import { SUGGEST_COMPETITIVE, SUGGEST_VERY_COMPETITIVE } from '../match/tuning.ts';
import { isDate, isHttpUrl } from './form.ts';

export const COMPETITIVENESS_FIELDS = [
  'competitiveness',
  'competitiveness_basis',
  'competitiveness_source_url',
  'competitiveness_last_checked',
] as const;
type FieldName = (typeof COMPETITIVENESS_FIELDS)[number];

export interface CompetitivenessValue {
  level: Competitiveness;
  basis: string;
  sourceUrl: string;
  lastChecked: string;
}

export function readCompetitiveness(
  values: Partial<Record<FieldName, string>>,
  today: string,
): { value: CompetitivenessValue | null; errors: Partial<Record<FieldName, MessageKey>> } {
  const errors: Partial<Record<FieldName, MessageKey>> = {};
  const level = values.competitiveness ?? '';
  if (level === '') return { value: null, errors };
  if (!(COMPETITIVENESS as readonly string[]).includes(level)) {
    errors.competitiveness = 'admin.error.choice';
  }
  const basis = values.competitiveness_basis ?? '';
  const sourceUrl = values.competitiveness_source_url ?? '';
  const lastChecked = values.competitiveness_last_checked || today;
  if (!basis) errors.competitiveness_basis = 'admin.error.required';
  if (!isHttpUrl(sourceUrl)) errors.competitiveness_source_url = 'admin.error.url';
  if (!isDate(lastChecked) || lastChecked > today) {
    errors.competitiveness_last_checked = 'admin.error.date';
  }
  if (Object.keys(errors).length > 0) return { value: null, errors };
  return { value: { level: level as Competitiveness, basis, sourceUrl, lastChecked }, errors };
}

/** The four columns to save (all null when not confirmed). */
export function competitivenessColumns(value: CompetitivenessValue | null) {
  return {
    competitiveness: value?.level ?? null,
    competitivenessBasis: value?.basis ?? null,
    competitivenessSourceUrl: value?.sourceUrl ?? null,
    competitivenessLastChecked: value?.lastChecked ?? null,
  };
}

/** Form values from the saved columns. */
export function competitivenessValues(row: {
  competitiveness: Competitiveness | null;
  competitivenessBasis: string | null;
  competitivenessSourceUrl: string | null;
  competitivenessLastChecked: string | null;
}): Record<FieldName, string> {
  return {
    competitiveness: row.competitiveness ?? '',
    competitiveness_basis: row.competitivenessBasis ?? '',
    competitiveness_source_url: row.competitivenessSourceUrl ?? '',
    competitiveness_last_checked: row.competitivenessLastChecked ?? '',
  };
}

/** A starting point from the best ranking position; null without any ranking. */
export function suggestCompetitiveness(r: {
  rankingQs: number | null;
  rankingThe: number | null;
  rankingArwu: number | null;
  rankingMoscow: number | null;
}): Competitiveness | null {
  const positions = [r.rankingQs, r.rankingThe, r.rankingArwu, r.rankingMoscow].filter(
    (p): p is number => p !== null,
  );
  if (positions.length === 0) return null;
  const best = Math.min(...positions);
  if (best <= SUGGEST_VERY_COMPETITIVE) return 'very_competitive';
  if (best <= SUGGEST_COMPETITIVE) return 'competitive';
  return 'open';
}
