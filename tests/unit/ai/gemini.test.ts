/* eslint-disable @typescript-eslint/no-non-null-assertion -- tests read rows they just wrote */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseAnswer, guardNumbers } from '../../../src/lib/ai/answer.ts';
import {
  aiEnabled,
  fakeAnswer,
  fakeMode,
  generate,
  lastFakeRequest,
  resetFakeRequest,
  TIMEOUT_MS,
} from '../../../src/lib/ai/gemini.ts';
import { RESPONSE_SCHEMA } from '../../../src/lib/ai/prompts.ts';

const request = { system: 'SYS', facts: '{"kind":"match_review","lang":"en","total_years":4}' };

afterEach(() => {
  vi.useRealTimers();
  resetFakeRequest();
});

describe('aiEnabled and fake mode', () => {
  it('is on with a key, or with the fake on localhost', () => {
    expect(aiEnabled({})).toBe(false);
    expect(aiEnabled({ GEMINI_API_KEY: '' })).toBe(false);
    expect(aiEnabled({ GEMINI_API_KEY: 'k' })).toBe(true);
    expect(aiEnabled({ GEMINI_FAKE: '1', SITE_URL: 'http://localhost:4321' })).toBe(true);
    expect(aiEnabled({ GEMINI_FAKE: '1', SITE_URL: 'http://127.0.0.1:4321' })).toBe(true);
  });

  it('never fakes on a real site, whatever the flag says', () => {
    const env = { GEMINI_FAKE: '1', SITE_URL: 'https://clavis.example' };
    expect(fakeMode(env)).toBe(false);
    expect(aiEnabled(env)).toBe(false);
    expect(fakeMode({ GEMINI_FAKE: '', SITE_URL: 'http://localhost:4321' })).toBe(false);
  });
});

describe('generate', () => {
  it('keeps only the answer parts when a thinking model adds its reasoning', async () => {
    const parts = [
      { text: 'thinking...', thought: true },
      { text: '{"summary":' },
      { text: '"x"}' },
    ];
    const out = await generate({ GEMINI_API_KEY: 'k', GEMINI_MODEL: 'm-1' }, request, {
      fetch: (async () =>
        Response.json({ candidates: [{ content: { parts } }] })) as unknown as typeof fetch,
    });
    expect(out).toEqual({ ok: true, text: '{"summary":"x"}' });
  });

  it('posts to the model with the key header, JSON mode and the schema', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ candidates: [{ content: { parts: [{ text: '{"summary":"x"}' }] } }] }),
    );
    const out = await generate(
      { GEMINI_API_KEY: 'secret-key', GEMINI_MODEL: 'm-1' },
      { ...request, schema: RESPONSE_SCHEMA },
      { fetch: fetchMock as unknown as typeof fetch },
    );
    expect(out).toEqual({ ok: true, text: '{"summary":"x"}' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/m-1:generateContent');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('secret-key');
    expect(url).not.toContain('secret-key');
    const body = JSON.parse(init.body as string);
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseSchema).toEqual(RESPONSE_SCHEMA);
    expect(body.systemInstruction.parts[0].text).toBe('SYS');
    expect(body.contents[0].parts[0].text).toBe(request.facts);
  });

  it('reports an HTTP error without logging the key or the facts', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const out = await generate({ GEMINI_API_KEY: 'secret-key' }, request, {
      fetch: (async () => new Response('no', { status: 429 })) as unknown as typeof fetch,
    });
    expect(out).toEqual({ ok: false, error: 'http' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-key');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('total_years');
    warn.mockRestore();
  });

  it('treats an empty reply and a network error as failures', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const env = { GEMINI_API_KEY: 'k' };
    expect(
      await generate(env, request, {
        fetch: (async () => Response.json({ candidates: [] })) as unknown as typeof fetch,
      }),
    ).toEqual({ ok: false, error: 'empty' });
    expect(
      await generate(env, request, {
        fetch: (async () => {
          throw new TypeError('down');
        }) as unknown as typeof fetch,
      }),
    ).toEqual({ ok: false, error: 'network' });
    warn.mockRestore();
  });

  it('gives up after 15 seconds', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const hanging = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal!.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      });
    const pending = generate({ GEMINI_API_KEY: 'k' }, request, {
      fetch: hanging as unknown as typeof fetch,
    });
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);
    expect(await pending).toEqual({ ok: false, error: 'timeout' });
    warn.mockRestore();
  });

  it('answers from the facts in fake mode, without a network call, and records the request', async () => {
    const fetchMock = vi.fn();
    const env = { GEMINI_FAKE: '1', SITE_URL: 'http://localhost:4321' };
    const out = await generate(env, request, { fetch: fetchMock as unknown as typeof fetch });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(out.ok).toBe(true);
    const body = lastFakeRequest() as { contents: { parts: { text: string }[] }[] };
    expect(body.contents[0]!.parts[0]!.text).toBe(request.facts);
  });
});

describe('fakeAnswer', () => {
  it('is valid, deterministic and uses only numbers from the facts', () => {
    for (const facts of [
      request.facts,
      '{"lang":"ru"}',
      '{"lang":"tk","top":[{"total_years":5}]}',
      'broken',
    ]) {
      const a = fakeAnswer(facts);
      expect(fakeAnswer(facts)).toEqual(a);
      const parsed = parseAnswer(a);
      expect(parsed).not.toBeNull();
      expect(guardNumbers(parsed!, facts)).not.toBeNull();
    }
  });
});
