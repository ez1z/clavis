import { describe, expect, test } from 'vitest';
import { costLine, fullCost, yearOfMonths } from '../../src/lib/costs.ts';

describe('full yearly cost', () => {
  test('converts each part with its own rate', () => {
    const line = costLine('visa', { amount: 2838, currency: 'MYR' }, 4.4);
    expect(line.usd).toBe(645);
    expect(costLine('visa', { amount: 110, currency: 'USD' }, null).usd).toBe(110);
  });

  test('keeps a known USD tuition as stored', () => {
    expect(costLine('tuition', { amount: 45000, currency: 'MYR' }, 4.4, 9999).usd).toBe(9999);
    expect(costLine('tuition', null, null, 8000).usd).toBe(8000);
  });

  test('no rate or no figure: not counted, never guessed', () => {
    const cost = fullCost([
      costLine('tuition', null, null, 8000),
      costLine('living', null, null),
      costLine('visa', { amount: 964, currency: 'TRY' }, null),
    ]);
    expect(cost.knownUsd).toBe(8000);
    expect(cost.complete).toBe(false);
    expect(cost.missing).toEqual(['living', 'visa']);
    expect(cost.local).toBeNull();
  });

  test('a local total only when every part shares one currency', () => {
    const tuition = costLine('tuition', { amount: 40000, currency: 'MYR' }, 4, 10000);
    const lines = [
      tuition,
      costLine('living', { amount: 18000, currency: 'MYR' }, 4),
      costLine('visa', { amount: 2000, currency: 'MYR' }, 4),
    ];
    const cost = fullCost(lines);
    expect(cost.complete).toBe(true);
    expect(cost.knownUsd).toBe(15000);
    expect(cost.local).toEqual({ amount: 60000, max: null, currency: 'MYR' });
    const mixed = fullCost([tuition, costLine('visa', { amount: 110, currency: 'EUR' }, 0.92)]);
    expect(mixed.local).toBeNull();
  });

  test('a monthly range makes the total a range', () => {
    const living = yearOfMonths({ min: 1000, max: 1500 }, 'MYR');
    expect(living).toEqual({ amount: 12000, max: 18000, currency: 'MYR' });
    expect(yearOfMonths({ min: 1000, max: null }, 'MYR').max).toBeNull();
    const cost = fullCost([
      costLine('tuition', null, null, 8000),
      costLine('living', living, 4),
      costLine('visa', { amount: 2000, currency: 'MYR' }, 4),
    ]);
    expect(cost.knownUsd).toBe(8000 + 3000 + 500);
    expect(cost.knownUsdMax).toBe(8000 + 4500 + 500);
  });
});
