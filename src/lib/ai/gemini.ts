/**
 * The one place that talks to Gemini (Google AI Studio's free API): a single
 * generateContent call that must answer in JSON, 15 seconds at most, no
 * retries. On localhost with GEMINI_FAKE=1 it answers from the facts instead,
 * so dev and e2e need no key and no network.
 */
import { RESPONSE_SCHEMA } from './prompts.ts';

export interface AiEnv {
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_FAKE?: string;
  SITE_URL?: string;
}

export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
/** Turkmen answers took up to ~16 s on gemini-3.5-flash-lite (2026-12-18); waiting costs no CPU time. */
export const TIMEOUT_MS = 25_000;
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface GenerateRequest {
  system: string;
  /** The facts, as the JSON text that is sent (and hashed for the saved answer). */
  facts: string;
  schema?: unknown;
  /** The local fake's reply for this kind of request (default: the facts review). */
  fake?: (facts: string) => unknown;
  /** Longer texts (an essay) take longer to answer. */
  timeoutMs?: number;
}

export type GenerateResult =
  { ok: true; text: string } | { ok: false; error: 'timeout' | 'network' | 'http' | 'empty' };

/** Same rule as DEV_MAILBOX (auth/server.ts): the fake exists only on a localhost site. */
export function fakeMode(env: AiEnv): boolean {
  const site = (env.SITE_URL ?? 'http://localhost:4321').replace(/\/$/, '');
  return env.GEMINI_FAKE === '1' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(site);
}

/** AI is on when there is a key or the local fake is active; otherwise buttons stay hidden. */
export function aiEnabled(env: AiEnv): boolean {
  return Boolean(env.GEMINI_API_KEY) || fakeMode(env);
}

export function modelOf(env: AiEnv): string {
  return env.GEMINI_MODEL || DEFAULT_MODEL;
}

let lastFake: unknown = null;

/** The body of the most recent fake call, so tests can check nothing personal was sent. */
export function lastFakeRequest(): unknown {
  return lastFake;
}

export function resetFakeRequest(): void {
  lastFake = null;
}

function requestBody({ system, facts, schema }: GenerateRequest) {
  return {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: facts }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema ?? RESPONSE_SCHEMA,
    },
  };
}

export async function generate(
  env: AiEnv,
  request: GenerateRequest,
  deps: { fetch?: typeof fetch } = {},
): Promise<GenerateResult> {
  const body = requestBody(request);
  if (fakeMode(env)) {
    lastFake = body;
    return { ok: true, text: JSON.stringify((request.fake ?? fakeAnswer)(request.facts)) };
  }
  if (!env.GEMINI_API_KEY) return { ok: false, error: 'http' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), request.timeoutMs ?? TIMEOUT_MS);
  try {
    const response = await (deps.fetch ?? fetch)(`${ENDPOINT}/${modelOf(env)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      // Status only: neither the key nor the facts go to the log.
      console.warn(`[clavis ai] Gemini answered ${response.status}`);
      return { ok: false, error: 'http' };
    }
    const data = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
    };
    // A thinking model may put its reasoning in parts of its own: keep only the answer.
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .filter((part) => !part.thought && typeof part.text === 'string')
      .map((part) => part.text)
      .join('');
    return typeof text === 'string' && text !== ''
      ? { ok: true, text }
      : { ok: false, error: 'empty' };
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    console.warn(`[clavis ai] Gemini call failed: ${aborted ? 'timeout' : 'network'}`);
    return { ok: false, error: aborted ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Fake answers
// ---------------------------------------------------------------------------

const FAKE_TEXT = {
  tk: {
    summary: 'Bu ýerli synag jogaby.',
    years: 'Jemi okuw ýyly',
    points: 'Synag nokady',
    next: 'Çeşmäni barlaň.',
  },
  ru: {
    summary: 'Это тестовый ответ.',
    years: 'Всего лет учёбы',
    points: 'Тестовый пункт',
    next: 'Проверьте источник.',
  },
  en: {
    summary: 'This is a local test answer.',
    years: 'Total years of study',
    points: 'Test point',
    next: 'Check the source.',
  },
} as const;

/** The first value of `total_years` anywhere in the facts, if there is one. */
function firstTotalYears(value: unknown): number | null {
  if (Array.isArray(value)) {
    for (const v of value) {
      const found = firstTotalYears(v);
      if (found !== null) return found;
    }
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'total_years' && typeof v === 'number') return v;
      const found = firstTotalYears(v);
      if (found !== null) return found;
    }
  }
  return null;
}

/** A valid, deterministic answer whose only number comes from the facts. */
export function fakeAnswer(factsJson: string) {
  let facts: unknown = null;
  try {
    facts = JSON.parse(factsJson);
  } catch {
    // Facts are always JSON; a broken string just gets the plain answer.
  }
  const lang = (facts as { lang?: string } | null)?.lang;
  const text = FAKE_TEXT[lang === 'tk' || lang === 'ru' ? lang : 'en'];
  const years = firstTotalYears(facts);
  return {
    summary: years === null ? text.summary : `${text.summary} ${text.years}: ${years}.`,
    points: [text.points],
    warnings: [],
    next: [text.next],
  };
}
