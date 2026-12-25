/**
 * Saved AI answers and the daily call counts, both in D1 (no KV writes: its
 * free limit is far too small). A saved answer is found by the hash of what
 * was asked, so the same facts never cost Gemini quota twice; counts are only
 * for real Gemini calls.
 */
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { addDays } from '../dates.ts';
import type { Db } from '../db/client.ts';
import { aiAnswers, aiUsage } from '../db/schema.ts';
import { parseAnswer, type Answer } from './answer.ts';
import { PROMPT_VERSION } from './prompts.ts';

export const PERSONAL_KEEP_DAYS = 7;
export const SHARED_KEEP_DAYS = 30;
export const USAGE_KEEP_DAYS = 2;

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Same kind, language, model, prompt version and facts: same key. */
export function answerKey(kind: string, lang: string, model: string, factsJson: string) {
  // The unit separator cannot appear in the parts, so different splits never collide.
  return sha256Hex([kind, lang, model, PROMPT_VERSION, factsJson].join('\u001f'));
}

export async function getSaved(db: Db, key: string): Promise<Answer | null> {
  const [row] = await db
    .select({ body: aiAnswers.body })
    .from(aiAnswers)
    .where(eq(aiAnswers.key, key))
    .limit(1);
  return row ? parseAnswer(row.body) : null;
}

export async function save(
  db: Db,
  row: { key: string; kind: string; lang: string; personal: boolean; answer: Answer },
  now: Date = new Date(),
): Promise<void> {
  await db
    .insert(aiAnswers)
    .values({
      key: row.key,
      kind: row.kind,
      lang: row.lang,
      personal: row.personal ? 1 : 0,
      body: JSON.stringify(row.answer),
      createdAt: now.toISOString(),
    })
    .onConflictDoNothing();
}

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

export const GLOBAL_SUBJECT = 'global';
export const userSubject = (userId: string) => `user:${userId}`;
/** Essay reviews send a whole essay, so they have a smaller daily cap of their own. */
export const essaySubject = (userId: string) => `essay:${userId}`;
/**
 * Keyed with a server secret that never reaches D1: a plain hash of an IPv4
 * address and the day could be reversed by trying all 2^32 addresses.
 */
export async function ipSubject(ip: string, day: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${day}|${ip}`));
  return `ip:${[...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export interface Caps {
  global: number;
  user: number;
  ip: number;
  /** Essay reviews per account (`essay:<id>`); without it the user cap applies. */
  essay?: number;
}

export type CapHit = 'global' | 'user' | 'ip' | 'essay';

const capKind = (subject: string): CapHit =>
  subject === GLOBAL_SUBJECT
    ? 'global'
    : subject.startsWith('user:')
      ? 'user'
      : subject.startsWith('essay:')
        ? 'essay'
        : 'ip';

const capFor = (caps: Caps, subject: string): number => {
  const kind = capKind(subject);
  return kind === 'essay' ? (caps.essay ?? caps.user) : caps[kind];
};

/**
 * Counts one real Gemini call against every subject, unless one is at its
 * cap: then nothing is counted and the cap that was hit is returned. Each
 * count is a guarded upsert, so two calls at once cannot pass the cap. The
 * shared global count goes last and earlier counts are undone on a refusal,
 * so one student at their cap never spends everyone's quota.
 */
export async function checkAndCount(
  db: Db,
  subjects: string[],
  caps: Caps,
  day: string,
): Promise<{ ok: true } | { ok: false; hit: CapHit }> {
  const rows = await db
    .select({ subject: aiUsage.subject, count: aiUsage.count })
    .from(aiUsage)
    .where(and(eq(aiUsage.day, day), inArray(aiUsage.subject, subjects)));
  const used = new Map(rows.map((r) => [r.subject, r.count]));
  for (const subject of subjects) {
    if ((used.get(subject) ?? 0) >= capFor(caps, subject)) {
      return { ok: false, hit: capKind(subject) };
    }
  }
  const ordered = [...subjects].sort(
    (a, b) => Number(a === GLOBAL_SUBJECT) - Number(b === GLOBAL_SUBJECT),
  );
  const done: string[] = [];
  for (const subject of ordered) {
    const cap = capFor(caps, subject);
    const counted = await db
      .insert(aiUsage)
      .values({ day, subject, count: 1 })
      .onConflictDoUpdate({
        target: [aiUsage.day, aiUsage.subject],
        set: { count: sql`${aiUsage.count} + 1` },
        setWhere: sql`${aiUsage.count} < ${cap}`,
      })
      .returning({ count: aiUsage.count });
    if (counted.length === 0) {
      if (done.length > 0) {
        await db
          .update(aiUsage)
          .set({ count: sql`${aiUsage.count} - 1` })
          .where(and(eq(aiUsage.day, day), inArray(aiUsage.subject, done)));
      }
      return { ok: false, hit: capKind(subject) };
    }
    done.push(subject);
  }
  return { ok: true };
}

/**
 * How many more real Gemini calls the subjects may make today: the smallest
 * room left under any of their caps (the global cap included when it is in
 * the list). Saved answers cost nothing, so this is what a student can still
 * ask that is new. One read of the (day, subject) primary key.
 */
export async function remaining(
  db: Db,
  subjects: string[],
  caps: Caps,
  day: string,
): Promise<number> {
  const rows = await db
    .select({ subject: aiUsage.subject, count: aiUsage.count })
    .from(aiUsage)
    .where(and(eq(aiUsage.day, day), inArray(aiUsage.subject, subjects)));
  const used = new Map(rows.map((r) => [r.subject, r.count]));
  return Math.max(
    0,
    Math.min(...subjects.map((subject) => capFor(caps, subject) - (used.get(subject) ?? 0))),
  );
}

/** The daily cron: personal answers go after a week, the rest after a month, counts after two days. */
export async function cleanupAi(db: Db, today: string) {
  const [personal, shared, usage] = await Promise.all([
    db
      .delete(aiAnswers)
      .where(
        and(
          eq(aiAnswers.personal, 1),
          lt(aiAnswers.createdAt, addDays(today, -PERSONAL_KEEP_DAYS)),
        ),
      )
      .returning({ key: aiAnswers.key }),
    db
      .delete(aiAnswers)
      .where(
        and(eq(aiAnswers.personal, 0), lt(aiAnswers.createdAt, addDays(today, -SHARED_KEEP_DAYS))),
      )
      .returning({ key: aiAnswers.key }),
    db
      .delete(aiUsage)
      .where(lt(aiUsage.day, addDays(today, -USAGE_KEEP_DAYS)))
      .returning({ day: aiUsage.day }),
  ]);
  return { answers: personal.length + shared.length, usage: usage.length };
}
