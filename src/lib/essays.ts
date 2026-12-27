/**
 * A student's application essays: write, save, link to a tracked application
 * and delete. No essay text is sent to any AI (Eziz, 2026-12-28). Plain functions over the Db, unit tested
 * against the local D1.
 *
 * Every read and write is scoped to the signed-in user (`user_id = ?`), so one
 * student can never see or change another's essay by guessing an id.
 */
import { and, count, desc, eq, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Lang } from '../i18n/config.ts';
import type { Db } from './db/client.ts';
import { essays, trackerItems } from './db/schema.ts';
import { countWords } from './essays-view.ts';

export { countWords };

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

/** A student writes a handful of essays; these stop runaway scripts, not people. */
export const MAX_ESSAYS = 30;
export const MAX_ESSAY_TITLE = 120;
export const MAX_ESSAY_PROMPT = 1500;
/** About 2,500 words: longer than any application essay. */
export const MAX_ESSAY_BODY = 15_000;
export const MAX_WORD_LIMIT = 5000;
/**
 * The largest request body the essay endpoint reads. A form sends the text
 * percent-encoded: a Cyrillic or Turkmen letter is 2 bytes, 6 characters once
 * encoded, so 15,000 of them need about 90 KB.
 */
export const MAX_ESSAY_REQUEST = 200_000;

const idSchema = z.coerce.number().int().positive().max(2_147_483_647);
/** Empty means none: a form sends "" for an empty field or "No application". */
const optionalId = z.union([z.literal('').transform(() => null), z.null(), idSchema]);
const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .transform((v) => v.trim() || null)
    .nullable();

export const essayIdSchema = idSchema;
export const essayTitleSchema = z.string().trim().min(1).max(MAX_ESSAY_TITLE);
export const wordLimitSchema = z.union([
  z.literal('').transform(() => null),
  z.null(),
  z.coerce.number().int().min(1).max(MAX_WORD_LIMIT),
]);

export const newEssaySchema = z.object({
  title: essayTitleSchema,
  prompt: optionalText(MAX_ESSAY_PROMPT).default(null),
  wordLimit: wordLimitSchema.default(null),
  trackerItemId: optionalId.default(null),
});
export type NewEssay = z.infer<typeof newEssaySchema>;

export const essayFieldsSchema = newEssaySchema.extend({
  // Line breaks from a form come as \r\n; keep the student's text otherwise as written.
  body: z
    .string()
    .transform((v) => v.replace(/\r\n?/g, '\n'))
    .pipe(z.string().max(MAX_ESSAY_BODY)),
});
export type EssayFields = z.infer<typeof essayFieldsSchema>;

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface EssaySummary {
  id: number;
  title: string;
  trackerItemId: number | null;
  wordLimit: number | null;
  words: number;
  updatedAt: Date;
}

export interface EssayView extends EssaySummary {
  prompt: string | null;
  body: string;
}

type Row = typeof essays.$inferSelect;

function summaryOf(row: Pick<Row, keyof Row>): EssaySummary {
  return {
    id: row.id,
    title: row.title,
    trackerItemId: row.trackerItemId,
    wordLimit: row.wordLimit,
    words: countWords(row.body),
    updatedAt: row.updatedAt,
  };
}

/** The user's essays, last changed first (the essays(user_id, updated_at) index). */
export function essayListQuery(db: Db, userId: string) {
  return db
    .select()
    .from(essays)
    .where(eq(essays.userId, userId))
    .orderBy(desc(essays.updatedAt), desc(essays.id))
    .limit(MAX_ESSAYS);
}

export async function listEssays(db: Db, userId: string): Promise<EssaySummary[]> {
  return (await essayListQuery(db, userId)).map(summaryOf);
}

/** The essays that belong to one tracked application. */
export function itemEssaysQuery(db: Db, userId: string, itemId: number) {
  return db
    .select()
    .from(essays)
    .where(and(eq(essays.trackerItemId, itemId), eq(essays.userId, userId)))
    .orderBy(desc(essays.updatedAt))
    .limit(MAX_ESSAYS);
}

export async function listItemEssays(
  db: Db,
  userId: string,
  itemId: number,
): Promise<EssaySummary[]> {
  return (await itemEssaysQuery(db, userId, itemId)).map(summaryOf);
}

/** One essay, only if it belongs to the user. */
export async function getEssay(db: Db, userId: string, id: number): Promise<EssayView | null> {
  const [row] = await db
    .select()
    .from(essays)
    .where(and(eq(essays.id, id), eq(essays.userId, userId)))
    .limit(1);
  if (!row) return null;
  return {
    ...summaryOf(row),
    prompt: row.prompt,
    body: row.body,
  };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/** Whether the tracked item exists and is the user's (null: no item, always fine). */
async function ownsItem(db: Db, userId: string, itemId: number | null): Promise<boolean> {
  if (itemId === null) return true;
  const [row] = await db
    .select({ id: trackerItems.id })
    .from(trackerItems)
    .where(and(eq(trackerItems.id, itemId), eq(trackerItems.userId, userId)))
    .limit(1);
  return Boolean(row);
}

export type CreateResult = { ok: true; id: number } | { ok: false; error: 'limit' | 'notFound' };

export async function createEssay(db: Db, userId: string, input: NewEssay): Promise<CreateResult> {
  if (!(await ownsItem(db, userId, input.trackerItemId))) return { ok: false, error: 'notFound' };
  const [counted] = await db.select({ n: count() }).from(essays).where(eq(essays.userId, userId));
  if ((counted?.n ?? 0) >= MAX_ESSAYS) return { ok: false, error: 'limit' };
  const [row] = await db
    .insert(essays)
    .values({
      userId,
      title: input.title,
      prompt: input.prompt,
      wordLimit: input.wordLimit,
      trackerItemId: input.trackerItemId,
    })
    .returning({ id: essays.id });
  return row ? { ok: true, id: row.id } : { ok: false, error: 'notFound' };
}

/** Saves every field. */
export async function saveEssay(
  db: Db,
  userId: string,
  id: number,
  input: EssayFields,
): Promise<boolean> {
  if (!(await ownsItem(db, userId, input.trackerItemId))) return false;
  const updated = await db
    .update(essays)
    .set({
      title: input.title,
      prompt: input.prompt,
      wordLimit: input.wordLimit,
      trackerItemId: input.trackerItemId,
      body: input.body,
      updatedAt: sql`(unixepoch() * 1000)`,
    })
    .where(and(eq(essays.id, id), eq(essays.userId, userId)))
    .returning({ id: essays.id });
  return updated.length > 0;
}

export async function deleteEssay(db: Db, userId: string, id: number): Promise<boolean> {
  const deleted = await db
    .delete(essays)
    .where(and(eq(essays.id, id), eq(essays.userId, userId)))
    .returning({ id: essays.id });
  return deleted.length > 0;
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

export const essaysPath = (lang: Lang, id?: number) =>
  id === undefined ? `/${lang}/my/essays` : `/${lang}/my/essays/${id}`;
