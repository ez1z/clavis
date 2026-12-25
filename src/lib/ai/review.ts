/**
 * Writes one AI review: a saved answer if the same question was answered
 * before, else (within the daily caps) one Gemini call whose reply must pass
 * the Zod shape and the number guard. Callers pass the facts and who is asking.
 */
import type { Lang } from '../../i18n/config.ts';
import { todayIn } from '../dates.ts';
import type { Db } from '../db/client.ts';
import { guardNumbers, parseAnswer, type Answer } from './answer.ts';
import { aiEnabled, generate, modelOf, type AiEnv } from './gemini.ts';
import { RESPONSE_SCHEMA, systemPrompt, type AiKind } from './prompts.ts';
import { answerKey, checkAndCount, GLOBAL_SUBJECT, getSaved, save, type Caps } from './store.ts';

export interface ReviewEnv extends AiEnv {
  AI_DAILY_CAP?: string;
  AI_USER_DAILY?: string;
  AI_IP_DAILY?: string;
  AI_ESSAY_DAILY?: string;
}

export type ReviewResult =
  { answer: Answer; saved: boolean } | { error: 'off' | 'limit' | 'failed' };

export interface ReviewRequest {
  kind: AiKind;
  lang: Lang;
  /** The facts JSON (facts.ts `factsJson`). */
  facts: string;
  /** Built from the reader's own answers or tracker: saved for a shorter time. */
  personal: boolean;
  /** `global` is added here; pass `user:<id>` and/or `ip:<hash>`. */
  subjects: string[];
}

export const DEFAULT_USER_DAILY = 15;
export const DEFAULT_IP_DAILY = 5;
/** Essay reviews per account per day: each one sends a whole essay (Eziz, 2026-12-25: 3). */
export const DEFAULT_ESSAY_DAILY = 3;
/** Below any free daily limit, so a missing var never opens the tap. */
export const DEFAULT_DAILY_CAP = 100;

function cap(value: string | undefined, fallback: number): number {
  return value !== undefined && /^\d{1,6}$/.test(value.trim()) ? Number(value) : fallback;
}

export function capsOf(env: ReviewEnv): Caps {
  return {
    global: cap(env.AI_DAILY_CAP, DEFAULT_DAILY_CAP),
    user: cap(env.AI_USER_DAILY, DEFAULT_USER_DAILY),
    ip: cap(env.AI_IP_DAILY, DEFAULT_IP_DAILY),
    essay: cap(env.AI_ESSAY_DAILY, DEFAULT_ESSAY_DAILY),
  };
}

export async function writeReview(
  env: ReviewEnv,
  db: Db,
  request: ReviewRequest,
  deps: { fetch?: typeof fetch; day?: string } = {},
): Promise<ReviewResult> {
  if (!aiEnabled(env)) return { error: 'off' };
  const { kind, lang, facts, personal } = request;
  const key = await answerKey(kind, lang, modelOf(env), facts);

  const saved = await getSaved(db, key);
  if (saved) return { answer: saved, saved: true };

  const counted = await checkAndCount(
    db,
    [GLOBAL_SUBJECT, ...request.subjects],
    capsOf(env),
    deps.day ?? todayIn(),
  );
  if (!counted.ok) return { error: 'limit' };

  const reply = await generate(
    env,
    { system: systemPrompt(kind, lang), facts, schema: RESPONSE_SCHEMA },
    deps,
  );
  if (!reply.ok) return { error: 'failed' };
  const parsed = parseAnswer(reply.text);
  const answer = parsed && guardNumbers(parsed, facts);
  if (!answer) return { error: 'failed' };

  await save(db, { key, kind, lang, personal, answer });
  return { answer, saved: false };
}
