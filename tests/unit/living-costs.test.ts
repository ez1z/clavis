import { describe, expect, test } from 'vitest';
import { readLivingCost } from '../../src/lib/admin/living-costs.ts';

const TODAY = '2026-12-09';
const base = {
  min: '600',
  max: '900',
  currency: 'EUR',
  lastChecked: '2026-12-01',
  sourceUrl: 'https://example.org/costs',
};

describe('readLivingCost', () => {
  test('a monthly range with its currency, date and source', () => {
    expect(readLivingCost(base, TODAY)).toEqual({
      row: {
        min: 600,
        max: 900,
        currency: 'EUR',
        lastChecked: '2026-12-01',
        sourceUrl: base.sourceUrl,
      },
      errors: {},
    });
  });

  test('one figure: no highest, or the same as the lowest', () => {
    expect(readLivingCost({ ...base, max: '' }, TODAY).row?.max).toBeNull();
    expect(readLivingCost({ ...base, max: '600' }, TODAY).row?.max).toBeNull();
  });

  test('an empty lowest clears the figure, whatever else is filled', () => {
    expect(readLivingCost({ ...base, min: '', max: '' }, TODAY)).toEqual({ row: null, errors: {} });
  });

  test('refuses a highest without a lowest, a reversed range, manat, a future date, no source', () => {
    expect(readLivingCost({ ...base, min: '' }, TODAY).errors.min).toBe('admin.error.required');
    expect(readLivingCost({ ...base, max: '500' }, TODAY).errors.max).toBe('admin.error.range');
    expect(readLivingCost({ ...base, currency: 'TMT' }, TODAY).errors.currency).toBe(
      'admin.error.currency',
    );
    expect(readLivingCost({ ...base, lastChecked: '2027-01-01' }, TODAY).errors.lastChecked).toBe(
      'admin.error.date',
    );
    expect(readLivingCost({ ...base, sourceUrl: '' }, TODAY).errors.sourceUrl).toBe(
      'admin.error.url',
    );
    expect(readLivingCost({ ...base, min: 'a lot' }, TODAY)).toMatchObject({
      row: null,
      errors: { min: 'admin.error.number' },
    });
  });
});
