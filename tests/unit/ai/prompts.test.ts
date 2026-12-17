import { describe, expect, it } from 'vitest';
import { LANGS } from '../../../src/i18n/config.ts';
import {
  AI_KINDS,
  PROMPT_VERSION,
  RESPONSE_SCHEMA,
  systemPrompt,
} from '../../../src/lib/ai/prompts.ts';

describe('prompts', () => {
  it('has a prompt for every kind and language with the strict rules', () => {
    expect(PROMPT_VERSION).toBeTruthy();
    for (const kind of AI_KINDS) {
      for (const lang of LANGS) {
        const p = systemPrompt(kind, lang);
        expect(p).toContain('Use only the facts');
        expect(p).toContain('not confirmed');
        expect(p).toMatch(/never promise or predict admission/i);
        expect(p).toMatch(/agents/i);
        expect(p).toMatch(/reported to any authority/i);
        expect(p).toContain('Good news never goes in "warnings"');
      }
    }
  });

  it('asks for the right language and style', () => {
    expect(systemPrompt('match_review', 'tk')).toMatch(/Turkmen \(Latin script\)[\s\S]*"siz"/);
    expect(systemPrompt('match_review', 'ru')).toMatch(/Russian[\s\S]*"вы"/);
    expect(systemPrompt('match_review', 'en')).toContain('English');
  });

  it('puts a Ministry approval with the good news, not under warnings', () => {
    const p = systemPrompt('record_summary', 'en');
    expect(p).toContain('Put a Ministry approval and open scholarships in "points"');
    expect(p).not.toMatch(/"warnings"[^.]*\(cost, deadline, Ministry status/);
    expect(RESPONSE_SCHEMA.properties.warnings.description).toMatch(/Never good news/);
  });

  it('asks Gemini for exactly the answer shape', () => {
    expect(Object.keys(RESPONSE_SCHEMA.properties)).toEqual([
      'summary',
      'points',
      'warnings',
      'next',
    ]);
    expect(RESPONSE_SCHEMA.required).toHaveLength(4);
  });
});
