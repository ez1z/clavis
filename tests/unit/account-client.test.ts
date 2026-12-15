import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  copyAnswersToProfile,
  forgetAnswers,
  OWNER_KEY,
  QUIZ_KEY,
  readAnswers,
  readOwner,
  writeAnswers,
} from '../../src/islands/account-client.ts';
import type { Draft } from '../../src/lib/match/draft.ts';

/** A browser with a working (or broken) localStorage. */
function browser(storage: Partial<Storage> | 'broken') {
  const store = new Map<string, string>();
  const localStorage =
    storage === 'broken'
      ? {
          getItem: () => {
            throw new Error('blocked');
          },
          setItem: () => {
            throw new Error('blocked');
          },
          removeItem: () => {
            throw new Error('blocked');
          },
        }
      : {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => void store.set(k, v),
          removeItem: (k: string) => void store.delete(k),
          ...storage,
        };
  vi.stubGlobal('window', { localStorage });
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const draft: Draft = {
  version: 2,
  role: 'student',
  start: 'unsure',
  fields: [],
  subjects: [],
  work: [],
  tests: {},
  englishLevel: null,
  grade5: 4.5,
};

describe('answers on this device', () => {
  it('storage that throws is ignored', () => {
    browser('broken');
    expect(readAnswers()).toBeNull();
    expect(() => writeAnswers(draft, '')).not.toThrow();
    expect(() => forgetAnswers()).not.toThrow();
    expect(readOwner()).toBe('');
  });

  it('old v1 answers are read as a draft', () => {
    const store = browser({});
    store.set(
      QUIZ_KEY,
      JSON.stringify({
        countries: ['TR'],
        field: 'law',
        budgetPerYearUsd: 5000,
        englishTest: null,
      }),
    );
    expect(readAnswers()).toMatchObject({
      version: 2,
      countries: ['TR'],
      fields: ['law'],
      budgetUsd: 5000,
    });
  });

  it('keeps who the answers belong to, and forgets both', () => {
    const store = browser({});
    writeAnswers(draft, 'owner-a');
    expect(readAnswers()).toMatchObject({ grade5: 4.5 });
    expect(readOwner()).toBe('owner-a');
    writeAnswers(draft, '');
    expect(store.has(OWNER_KEY)).toBe(false);
    forgetAnswers();
    expect(readAnswers()).toBeNull();
  });

  it("never copies another account's answers to the profile", async () => {
    browser({});
    writeAnswers(draft, 'owner-a');
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      calls.push(init?.method ?? 'GET');
      return new Response(JSON.stringify({ signedIn: true, owner: 'owner-b', quiz: null }));
    });
    await copyAnswersToProfile('en');
    expect(calls).toEqual(['GET']);
    // Answers from no account (or the same one) are copied, and become theirs.
    writeAnswers(draft, '');
    await copyAnswersToProfile('en');
    expect(calls).toEqual(['GET', 'GET', 'PUT']);
    expect(readOwner()).toBe('owner-b');
  });
});
