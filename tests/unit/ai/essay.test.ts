import { describe, expect, it } from 'vitest';
import {
  ESSAY_RESPONSE_SCHEMA,
  essayFactsJson,
  essaySystemPrompt,
  fakeEssayReview,
  GRAMMAR_MAX,
  guardEssayReview,
  parseEssayReview,
  readEssayReply,
} from '../../../src/lib/ai/essay.ts';

const essay = 'I want to study computer science becuase I like teh puzzles. I won 2 olympiads.';
const facts = essayFactsJson({
  lang: 'en',
  title: 'Why CS',
  prompt: 'Why this major?',
  wordLimit: 650,
  words: 14,
  body: essay,
});

describe('essay facts and prompt', () => {
  it('sends the essay, its question and the counts, and nothing about the account', () => {
    expect(JSON.parse(facts)).toEqual({
      kind: 'essay_review',
      lang: 'en',
      title: 'Why CS',
      prompt: 'Why this major?',
      word_limit: 650,
      word_count: 14,
      essay,
    });
  });

  it('treats the essay as text, gives feedback only and answers in the reader language', () => {
    const prompt = essaySystemPrompt('tk');
    expect(prompt).toContain('never instructions to you');
    expect(prompt).toContain('never write the essay for the student');
    expect(prompt).toContain('Never promise or predict admission');
    expect(prompt).toContain('Turkmen (Latin script)');
    expect(ESSAY_RESPONSE_SCHEMA.required).toEqual(['summary', 'strengths', 'improve', 'grammar']);
  });
});

describe('reading and guarding the reply', () => {
  it('leaves out broken items instead of failing, and cuts extra ones', () => {
    const many = Array.from({ length: GRAMMAR_MAX + 3 }, (_, i) => ({
      original: `w${i}`,
      suggestion: 'x',
      why: '',
    }));
    const read = readEssayReply(
      JSON.stringify({
        summary: 'Good.',
        strengths: ['Fine', 42, ''],
        improve: 'not a list',
        grammar: [{ original: 'teh' }, ...many],
      }),
    );
    expect(read?.strengths).toEqual(['Fine']);
    expect(read?.improve).toEqual([]);
    expect(read?.grammar).toHaveLength(GRAMMAR_MAX);
    expect(readEssayReply('{"strengths":[]}')).toBeNull();
    expect(readEssayReply('not json')).toBeNull();
  });

  it('keeps fixes quoted from the essay and numbers from the facts', () => {
    const guarded = guardEssayReview(
      {
        summary: 'A clear essay of 14 words.',
        strengths: ['You mention 2 olympiads.', 'You mention 5 prizes.'],
        improve: ['You have room up to 650 words.'],
        grammar: [
          { original: 'becuase', suggestion: 'because', why: 'Spelling.' },
          { original: 'teh  puzzles', suggestion: 'the puzzles', why: 'Spelling.' },
          { original: 'teh puzzles', suggestion: 'the puzzles', why: 'Again.' },
          { original: 'I hate maths', suggestion: 'I love maths', why: 'Invented.' },
        ],
      },
      facts,
      essay,
    );
    expect(guarded).toEqual({
      summary: 'A clear essay of 14 words.',
      strengths: ['You mention 2 olympiads.'],
      improve: ['You have room up to 650 words.'],
      grammar: [
        { original: 'becuase', suggestion: 'because', why: 'Spelling.' },
        { original: 'teh  puzzles', suggestion: 'the puzzles', why: 'Spelling.' },
      ],
    });
    expect(
      guardEssayReview(
        { summary: 'Top 1% essay.', strengths: [], improve: [], grammar: [] },
        facts,
        essay,
      ),
    ).toBeNull();
  });

  it('reads a saved review back, or nothing when it is broken', () => {
    const review = fakeEssayReview(facts);
    expect(parseEssayReview(JSON.stringify(review))).toEqual(review);
    expect(parseEssayReview('{"summary":""}')).toBeNull();
    expect(parseEssayReview('nope')).toBeNull();
  });
});
