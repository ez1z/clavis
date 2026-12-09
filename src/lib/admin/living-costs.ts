/**
 * Monthly living costs for an international student, as a university
 * publishes them (on its admin form) or as an estimate for a city
 * (/admin/cities). An empty minimum clears the figure, so the site falls back
 * to the city estimate, then to "Not confirmed".
 */
import type { MessageKey } from '../../i18n/index.ts';
import { isCurrencyCode } from '../format.ts';
import { isDate, isHttpUrl, optionalInt } from './form.ts';

export interface LivingCostValues {
  min: string;
  max: string;
  currency: string;
  lastChecked: string;
  sourceUrl: string;
}

export type LivingCostErrors = Partial<Record<keyof LivingCostValues, MessageKey>>;

export interface LivingCostRow {
  min: number;
  max: number | null;
  currency: string;
  lastChecked: string;
  sourceUrl: string;
}

/** Null row: cleared (or invalid; see `errors`). */
export function readLivingCost(
  values: LivingCostValues,
  today: string,
): { row: LivingCostRow | null; errors: LivingCostErrors } {
  const errors: LivingCostErrors = {};
  const min = optionalInt(values.min, 0, 100_000_000);
  const max = optionalInt(values.max, 0, 100_000_000);
  if (min === undefined) errors.min = 'admin.error.number';
  if (max === undefined) errors.max = 'admin.error.number';
  if (min === null) {
    if (max !== null && max !== undefined) errors.min = 'admin.error.required';
    return { row: null, errors };
  }
  if (min === undefined || max === undefined) return { row: null, errors };
  if (max !== null && max < min) errors.max = 'admin.error.range';
  if (!isCurrencyCode(values.currency) || values.currency === 'TMT')
    errors.currency = 'admin.error.currency';
  if (!isDate(values.lastChecked) || values.lastChecked > today)
    errors.lastChecked = 'admin.error.date';
  if (!isHttpUrl(values.sourceUrl)) errors.sourceUrl = 'admin.error.url';
  if (Object.keys(errors).length > 0) return { row: null, errors };
  return {
    row: {
      min,
      max: max === min ? null : max,
      currency: values.currency,
      lastChecked: values.lastChecked,
      sourceUrl: values.sourceUrl,
    },
    errors,
  };
}
