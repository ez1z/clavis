/**
 * City facts on /admin/cities: for each fact a value, its source and the
 * date it was checked. An empty value clears the fact ("Not confirmed").
 */
import type { MessageKey } from '../../i18n/index.ts';
import type { cityFacts } from '../db/schema.ts';
import {
  CITY_SIZES,
  CLIMATES,
  SAFETY_LEVELS,
  STUDENT_LIFE,
  TURKMEN_PRESENCE,
} from '../db/values.ts';
import { isDate, isHttpUrl } from './form.ts';

/** Form name → column prefix and the values it may take, in display order. */
export const CITY_FACTS = [
  { name: 'size', column: 'size', values: CITY_SIZES, label: 'city.size' },
  { name: 'climate', column: 'climate', values: CLIMATES, label: 'city.climate' },
  { name: 'safety', column: 'safety', values: SAFETY_LEVELS, label: 'city.safety' },
  {
    name: 'student_life',
    column: 'studentLife',
    values: STUDENT_LIFE,
    label: 'city.studentLife',
  },
  {
    name: 'turkmen_students',
    column: 'turkmenStudents',
    values: TURKMEN_PRESENCE,
    label: 'city.turkmen',
  },
] as const;

export type CityFactsRow = Omit<typeof cityFacts.$inferInsert, 'countryCode' | 'city'>;

export function readCityFacts(
  values: Record<string, string>,
  today: string,
): { row: CityFactsRow; errors: Record<string, MessageKey> } {
  const errors: Record<string, MessageKey> = {};
  const row: Record<string, string | null> = {};
  for (const fact of CITY_FACTS) {
    const value = values[fact.name] ?? '';
    const sourceUrl = values[`${fact.name}_source_url`] ?? '';
    const lastChecked = values[`${fact.name}_last_checked`] || today;
    row[fact.column] = null;
    row[`${fact.column}SourceUrl`] = null;
    row[`${fact.column}LastChecked`] = null;
    if (value === '') continue;
    if (!(fact.values as readonly string[]).includes(value)) {
      errors[fact.name] = 'admin.error.choice';
    }
    if (!isHttpUrl(sourceUrl)) errors[`${fact.name}_source_url`] = 'admin.error.url';
    if (!isDate(lastChecked) || lastChecked > today) {
      errors[`${fact.name}_last_checked`] = 'admin.error.date';
    }
    row[fact.column] = value;
    row[`${fact.column}SourceUrl`] = sourceUrl;
    row[`${fact.column}LastChecked`] = lastChecked;
  }
  return { row: row as CityFactsRow, errors };
}
