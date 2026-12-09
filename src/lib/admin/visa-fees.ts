/**
 * A country's first-year visa and permit fees, edited in /admin/countries.
 * An empty amount clears them, so the site shows "Not confirmed".
 */
import { eq } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import type { MessageKey } from '../../i18n/index.ts';
import type { Db } from '../db/client.ts';
import { countries } from '../db/schema.ts';
import { isCurrencyCode } from '../format.ts';
import { isDate, isHttpUrl, optionalInt, text, translated, type Translated } from './form.ts';
import { textStatements } from './texts.ts';

export interface VisaFeeValues {
  amount: string;
  currency: string;
  note: Translated;
  lastChecked: string;
  sourceUrl: string;
}

export type VisaFeeErrors = Partial<Record<keyof VisaFeeValues, MessageKey>>;

export interface VisaFeeRow {
  amount: number | null;
  currency: string | null;
  note: string | null;
  lastChecked: string | null;
  sourceUrl: string | null;
}

export function readVisaFeeForm(
  form: FormData,
  today: string,
): {
  values: VisaFeeValues;
  row: VisaFeeRow;
  errors: VisaFeeErrors;
} {
  const values: VisaFeeValues = {
    amount: text(form, 'amount'),
    currency: text(form, 'currency').toUpperCase(),
    note: translated(form, 'note'),
    lastChecked: text(form, 'last_checked') || today,
    sourceUrl: text(form, 'source_url'),
  };
  const errors: VisaFeeErrors = {};
  const amount = optionalInt(values.amount, 0, 100_000_000);
  if (amount === undefined) errors.amount = 'admin.error.number';
  if (amount === null || amount === undefined) {
    return {
      values,
      errors,
      row: { amount: null, currency: null, note: null, lastChecked: null, sourceUrl: null },
    };
  }
  if (!isCurrencyCode(values.currency) || values.currency === 'TMT')
    errors.currency = 'admin.error.currency';
  if (!isDate(values.lastChecked) || values.lastChecked > today)
    errors.lastChecked = 'admin.error.date';
  if (!isHttpUrl(values.sourceUrl)) errors.sourceUrl = 'admin.error.url';
  return {
    values,
    errors,
    row: {
      amount,
      currency: values.currency,
      note: values.note.en || null,
      lastChecked: values.lastChecked,
      sourceUrl: values.sourceUrl,
    },
  };
}

/** The update and the tk/ru note rows; a cleared amount clears the notes too. */
export function visaFeeStatements(
  db: Db,
  code: string,
  row: VisaFeeRow,
  note: Translated,
): BatchItem<'sqlite'>[] {
  const cleared = row.amount === null;
  return [
    db
      .update(countries)
      .set({
        visaFeeAmount: row.amount,
        visaFeeCurrency: row.currency,
        visaFeeNote: row.note,
        visaFeeLastChecked: row.lastChecked,
        visaFeeSourceUrl: row.sourceUrl,
      })
      .where(eq(countries.code, code)),
    ...textStatements(db, 'country', code, 'visa_fee_note', {
      tk: cleared ? '' : note.tk,
      ru: cleared ? '' : note.ru,
    }),
  ];
}
