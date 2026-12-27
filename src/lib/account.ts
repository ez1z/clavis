/**
 * Account data: profile, quick-question answers, saved items, and deleting an
 * account with everything in it. Plain functions over the Db so they are unit
 * tested against the local D1.
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import * as z from 'zod';
import { LANGS, type Lang } from '../i18n/config.ts';
import { findReportTarget, type ReportTarget } from './db/catalog.ts';
import type { Db } from './db/client.ts';
import { profiles, savedItems, user, verification } from './db/schema.ts';
import { readStored, type Draft } from './match/answers.ts';
import { REMINDER_CHANNELS, SAVED_ITEM_TYPES, type SavedItemType } from './db/values.ts';
import { trackTarget, trackTargetSchema, type TrackTarget } from './tracker.ts';

export type Profile = typeof profiles.$inferSelect;

/** The profile row, created on first use with the language the student is reading in. */
export async function ensureProfile(db: Db, userId: string, lang: Lang): Promise<Profile> {
  await db.insert(profiles).values({ userId, preferredLang: lang }).onConflictDoNothing();
  const [row] = await db.select().from(profiles).where(eq(profiles.userId, userId)).limit(1);
  if (!row) throw new Error('profile missing after insert');
  return row;
}

export { THEME_COOKIE, THEMES, type Theme } from './theme.ts';

export const profileSchema = z.object({
  preferredLang: z.enum(LANGS).optional(),
  reminderChannel: z.enum(REMINDER_CHANNELS).optional(),
  /** Telegram alerts (lib/bot/alerts.ts); only kept when Telegram is linked. */
  notifyReplies: z.boolean().optional(),
  notifyChanges: z.boolean().optional(),
  displayName: z
    .string()
    .trim()
    .max(40)
    .transform((s) => (s === '' ? null : s))
    .nullable()
    .optional(),
});
export type ProfilePatch = z.infer<typeof profileSchema>;

export async function updateProfile(db: Db, userId: string, patch: ProfilePatch): Promise<void> {
  const values = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined),
  ) as ProfilePatch;
  if (Object.keys(values).length === 0) return;
  await db.update(profiles).set(values).where(eq(profiles.userId, userId));
}

// ---------------------------------------------------------------------------
// Find my match answers
// ---------------------------------------------------------------------------

/** Answers from a device: a v2 draft, or old v1 quick-question answers (converted). */
export const answersSchema = z.unknown().transform((value, ctx) => {
  const draft = readStored(value);
  if (draft) return draft;
  ctx.addIssue({ code: 'custom', message: 'invalid answers' });
  return z.NEVER;
});

/**
 * An opaque tag for the account the answers on a device belong to (from
 * /api/me), so another account signing in there never imports them. A hash,
 * so the browser never holds the account id itself.
 */
export async function ownerTag(userId: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`clavis-answers:${userId}`),
  );
  return [...new Uint8Array(bytes)]
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function setQuiz(db: Db, userId: string, answers: Draft): Promise<void> {
  await db.update(profiles).set({ quiz: answers }).where(eq(profiles.userId, userId));
}

// ---------------------------------------------------------------------------
// Saved items
// ---------------------------------------------------------------------------

export const savedItemSchema = z.object({
  type: z.enum(SAVED_ITEM_TYPES),
  id: z.coerce.number().int().positive().max(2_147_483_647),
});
export type SavedItemRef = z.infer<typeof savedItemSchema>;

/** Only published records can be saved. */
export async function itemExists(db: Db, item: SavedItemRef): Promise<boolean> {
  return (await findReportTarget(db, 'en', item.type, item.id)) !== null;
}

export async function setSaved(
  db: Db,
  userId: string,
  item: SavedItemRef,
  saved: boolean,
): Promise<'ok' | 'notFound'> {
  if (!saved) {
    await db
      .delete(savedItems)
      .where(
        and(
          eq(savedItems.userId, userId),
          eq(savedItems.itemType, item.type),
          eq(savedItems.itemId, item.id),
        ),
      );
    return 'ok';
  }
  if (!(await itemExists(db, item))) return 'notFound';
  await db
    .insert(savedItems)
    .values({ userId, itemType: item.type, itemId: item.id })
    .onConflictDoNothing();
  return 'ok';
}

/** One saved row, by its primary key. */
export function savedCheckQuery(db: Db, userId: string, item: SavedItemRef) {
  return db
    .select({ n: sql<number>`1` })
    .from(savedItems)
    .where(
      and(
        eq(savedItems.userId, userId),
        eq(savedItems.itemType, item.type),
        eq(savedItems.itemId, item.id),
      ),
    )
    .limit(1);
}

export async function isSaved(db: Db, userId: string, item: SavedItemRef): Promise<boolean> {
  const [row] = await savedCheckQuery(db, userId, item);
  return row !== undefined;
}

/** A saved row, with the record it points to (null once it is unpublished). */
export interface SavedEntry {
  type: SavedItemType;
  id: number;
  savedAt: Date;
  target: ReportTarget | null;
}

/** A student saves dozens of things, not thousands; past this the list stops. */
export const MAX_SAVED = 200;

/** A user's saved rows, newest first (the primary key starts with user_id). */
export function savedListQuery(db: Db, userId: string) {
  return db
    .select()
    .from(savedItems)
    .where(eq(savedItems.userId, userId))
    .orderBy(desc(savedItems.createdAt))
    .limit(MAX_SAVED);
}

export async function listSaved(db: Db, userId: string, lang: Lang): Promise<SavedEntry[]> {
  const rows = await savedListQuery(db, userId);
  const targets = await Promise.all(
    rows.map((r) => findReportTarget(db, lang, r.itemType, r.itemId)),
  );
  return rows.map((r, i) => ({
    type: r.itemType,
    id: r.itemId,
    savedAt: r.createdAt,
    target: targets[i] ?? null,
  }));
}

// ---------------------------------------------------------------------------
// Pending action: what the student tried before signing in
// ---------------------------------------------------------------------------

/** `save:program:101` or `track:pathway:3`. */
export type PendingAction =
  { kind: 'save'; item: SavedItemRef } | { kind: 'track'; target: TrackTarget };

export function parsePendingAction(value: unknown): PendingAction | null {
  if (typeof value !== 'string') return null;
  const [kind, type, id, ...rest] = value.split(':');
  if (rest.length > 0) return null;
  if (kind === 'save') {
    const item = savedItemSchema.safeParse({ type, id });
    return item.success ? { kind: 'save', item: item.data } : null;
  }
  if (kind === 'track') {
    const target = trackTargetSchema.safeParse({ type, id });
    return target.success ? { kind: 'track', target: target.data } : null;
  }
  return null;
}

export function serializePendingAction(action: PendingAction): string {
  return action.kind === 'save'
    ? `save:${action.item.type}:${action.item.id}`
    : `track:${action.target.type}:${action.target.id}`;
}

/** Finishes the action; a path to go to instead of `next` (the new tracker item), or null. */
export async function runPendingAction(
  db: Db,
  userId: string,
  lang: Lang,
  action: PendingAction,
): Promise<string | null> {
  if (action.kind === 'save') {
    await setSaved(db, userId, action.item, true);
    return null;
  }
  const result = await trackTarget(db, userId, action.target);
  return result.ok ? `/${lang}/my/tracker/${result.id}` : null;
}

// ---------------------------------------------------------------------------
// Deleting an account
// ---------------------------------------------------------------------------

/**
 * Deletes the user. Every table that holds a user's data references `user.id`
 * with ON DELETE CASCADE (sessions, sign-in methods, profile, saved items,
 * tracker, share links, posts, votes, reports, badges), so one statement
 * removes it all. Admin audit entries keep the change but lose the name
 * (ON DELETE SET NULL).
 */
export async function deleteAccount(db: Db, userId: string): Promise<void> {
  const [row] = await db.select({ email: user.email }).from(user).where(eq(user.id, userId));
  if (!row) return;
  const email = row.email.toLowerCase();
  await db.batch([
    db.delete(user).where(eq(user.id, userId)),
    // Unused sign-in codes are keyed by address (`sign-in-otp-<email>`), not by user.
    db.delete(verification).where(
      inArray(
        verification.identifier,
        OTP_TYPES.map((type) => `${type}-otp-${email}`),
      ),
    ),
  ]);
}

const OTP_TYPES = ['sign-in', 'change-email', 'email-verification', 'forget-password'];
