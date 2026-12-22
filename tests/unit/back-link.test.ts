import { describe, expect, it } from 'vitest';
import { goesBackTo } from '../../src/lib/back-link.ts';

const origin = 'https://clavis.example';

describe('goesBackTo', () => {
  it('goes back to the university page the programme was opened from', () => {
    expect(
      goesBackTo(
        '/en/universities/universiti-malaya',
        `${origin}/en/universities/universiti-malaya`,
        origin,
        3,
      ),
    ).toBe(true);
  });

  it('goes back to the search the student came from, with its own query', () => {
    expect(
      goesBackTo(
        '/en/search?tab=universities',
        `${origin}/en/search?q=malaya&tab=universities&country=MY`,
        origin,
        4,
      ),
    ).toBe(true);
  });

  it('opens the fixed link when the previous page is another page', () => {
    expect(goesBackTo('/en/search', `${origin}/en/universities/universiti-malaya`, origin, 3)).toBe(
      false,
    );
    expect(goesBackTo('/en/universities/um', `${origin}/ru/universities/um`, origin, 3)).toBe(
      false,
    );
  });

  it('opens the fixed link with no referrer, another site or no history', () => {
    expect(goesBackTo('/en/universities/um', '', origin, 3)).toBe(false);
    expect(
      goesBackTo('/en/universities/um', 'https://other.example/en/universities/um', origin, 3),
    ).toBe(false);
    expect(goesBackTo('/en/universities/um', `${origin}/en/universities/um`, origin, 1)).toBe(
      false,
    );
    expect(goesBackTo('/en/universities/um', 'not a url', origin, 3)).toBe(false);
  });
});
