/**
 * Requests to the Clavis team: a fix to a record ("the price is wrong"), a
 * missing university or scholarship, a broken page, a translation fix, a
 * feature idea, or anything else.
 *
 * - Sending one needs sign-in, and each student can send 5 in 24 hours.
 * - The sender picks private (only they and admins see it) or public (on the
 *   requests board, where other signed-in students vote "I want this too").
 * - Admins move a request from new to in progress, then done or declined, and
 *   can write an answer and take a public one off the board (`hidden`).
 *
 * Text is plain and stored as written; pages escape it (components/PostBody).
 * Plain functions over the Db, unit tested against the local D1.
 */
import { and, desc, eq, gte, inArray, sql, type SQL } from 'drizzle-orm';
import * as z from 'zod';
import type { Lang } from '../i18n/config.ts';
import { safeNextPath } from './auth/next.ts';
import type { Db } from './db/client.ts';
import { findReportTarget, type ReportTarget } from './db/catalog.ts';
import { profiles, requests, requestVotes } from './db/schema.ts';
import {
  REQUEST_FIELDS,
  REQUEST_KINDS,
  REQUEST_TARGETS,
  REQUEST_VISIBILITIES,
  type RequestField,
  type RequestKind,
  type RequestStatus,
  type RequestTarget,
  type RequestVisibility,
} from './db/values.ts';
import { cleanText } from './discussions.ts';

// ---------------------------------------------------------------------------
// Limits and validation
// ---------------------------------------------------------------------------

/** Eziz's rule (2026-12-27): sign-in first, then 5 requests a day. */
export const REQUESTS_PER_DAY = 5;
export const TITLE_MIN = 5;
export const TITLE_MAX = 120;
export const BODY_MAX = 2000;
export const VALUE_MAX = 500;
export const URL_MAX = 500;
export const NOTE_MAX = 1000;
export const BOARD_PAGE = 20;
export const MINE_LIMIT = 100;
const DAY_MS = 86_400_000;

/** Which extra fields each kind keeps; the rest are dropped before saving. */
export const KIND_FIELDS: Record<
  RequestKind,
  readonly ('target' | 'field' | 'proposedValue' | 'sourceUrl' | 'pagePath')[]
> = {
  data: ['target', 'field', 'proposedValue', 'sourceUrl'],
  missing: ['sourceUrl'],
  broken: ['pagePath'],
  translation: ['pagePath', 'proposedValue'],
  feature: [],
  other: [],
};

const idSchema = z.coerce.number().int().positive().max(2_147_483_647);
const blank = z.literal('').transform(() => null);
const orNull = <T extends z.ZodType>(schema: T) =>
  z
    .union([blank, schema, z.null()])
    .optional()
    .transform((v) => v ?? null);

const lineText = (min: number, max: number) =>
  z
    .string()
    .max(max * 2)
    .transform((s) => cleanText(s).replace(/\s+/g, ' '))
    .pipe(z.string().min(min).max(max));

/** An https address with a dotted host and no user name or password in it. */
export function cleanHttpsUrl(value: string): string | null {
  const text = value.trim();
  if (text.length === 0 || text.length > URL_MAX) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (!url.hostname.includes('.') || url.hostname.endsWith('.')) return null;
    return url.href.length > URL_MAX ? null : url.href;
  } catch {
    return null;
  }
}

const httpsUrl = z
  .string()
  .max(URL_MAX * 2)
  .transform((s, ctx) => {
    const url = cleanHttpsUrl(s);
    if (url === null) {
      ctx.addIssue({ code: 'custom', message: 'https' });
      return z.NEVER;
    }
    return url;
  });

/**
 * A page on this site, e.g. `/tk/programs/x`. A full address that someone
 * pasted keeps only its path, so nothing here ever links off the site.
 */
export function cleanSitePath(value: string): string | null {
  let text = value.trim();
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      text = `${url.pathname}${url.search}`;
    } catch {
      return null;
    }
  }
  return safeNextPath(text);
}

const sitePath = z
  .string()
  .max(URL_MAX)
  .transform((s, ctx) => {
    const path = cleanSitePath(s);
    if (path === null) {
      ctx.addIssue({ code: 'custom', message: 'path' });
      return z.NEVER;
    }
    return path;
  });

export const requestInputSchema = z
  .object({
    kind: z.enum(REQUEST_KINDS),
    visibility: z.enum(REQUEST_VISIBILITIES).default('private'),
    title: lineText(TITLE_MIN, TITLE_MAX),
    body: z
      .string()
      .max(BODY_MAX * 2)
      .optional()
      .transform((s) => cleanText(s ?? ''))
      .pipe(z.string().max(BODY_MAX)),
    field: orNull(z.enum(REQUEST_FIELDS)),
    proposedValue: orNull(lineText(1, VALUE_MAX)),
    sourceUrl: orNull(httpsUrl),
    pagePath: orNull(sitePath),
    entityType: orNull(z.enum(REQUEST_TARGETS)),
    entityId: orNull(idSchema),
  })
  .transform((input) => {
    // Keep only what this kind uses, so a stray field from the form isn't saved.
    const keep = new Set(KIND_FIELDS[input.kind]);
    const hasTarget = keep.has('target') && input.entityType !== null && input.entityId !== null;
    return {
      kind: input.kind,
      visibility: input.visibility,
      title: input.title,
      body: input.body,
      field: keep.has('field') ? (input.field ?? 'other') : null,
      proposedValue: keep.has('proposedValue') ? input.proposedValue : null,
      sourceUrl: keep.has('sourceUrl') ? input.sourceUrl : null,
      pagePath: keep.has('pagePath') ? input.pagePath : null,
      entityType: hasTarget ? input.entityType : null,
      entityId: hasTarget ? input.entityId : null,
    };
  });
export type RequestInput = z.output<typeof requestInputSchema>;

/** Why a request couldn't be read, for the form's message. */
export function inputError(error: z.ZodError): RequestError {
  const issue = error.issues[0];
  const field = issue?.path[0];
  if (field === 'sourceUrl') return 'url';
  if (field === 'title') return issue?.code === 'too_big' ? 'long' : 'title';
  if (field === 'body' || field === 'proposedValue') return 'long';
  return 'invalid';
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

export type RequestError = 'daily' | 'target' | 'invalid' | 'title' | 'long' | 'url';

/** This student's requests in the last 24 hours (requests_user_created_idx). */
export async function requestsToday(db: Db, userId: string, now: Date = new Date()) {
  const since = new Date(now.getTime() - DAY_MS);
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(requests)
    .where(and(eq(requests.userId, userId), gte(requests.createdAt, since)));
  return Number(row?.n ?? 0);
}

export async function createRequest(
  db: Db,
  userId: string,
  lang: Lang,
  input: RequestInput,
  now: Date = new Date(),
): Promise<{ ok: true; id: number } | { ok: false; error: RequestError }> {
  if ((await requestsToday(db, userId, now)) >= REQUESTS_PER_DAY) {
    return { ok: false, error: 'daily' };
  }
  if (input.entityType !== null && input.entityId !== null) {
    // Only a published record can be the subject of a fix.
    if (!(await findReportTarget(db, lang, input.entityType, input.entityId))) {
      return { ok: false, error: 'target' };
    }
  }
  const [row] = await db
    .insert(requests)
    .values({ ...input, userId, lang, createdAt: now, updatedAt: now })
    .returning({ id: requests.id });
  if (!row) throw new Error('request insert returned nothing');
  return { ok: true, id: row.id };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export interface RequestSummary {
  id: number;
  kind: RequestKind;
  visibility: RequestVisibility;
  status: RequestStatus;
  hidden: boolean;
  title: string;
  voteCount: number;
  createdAt: Date;
  /** Null for rows copied from the old mistake reports. */
  author: { id: string; nickname: string | null } | null;
  hasAnswer: boolean;
}

export interface RequestView extends RequestSummary {
  body: string;
  field: RequestField | null;
  proposedValue: string | null;
  sourceUrl: string | null;
  pagePath: string | null;
  lang: Lang;
  adminNote: string | null;
  updatedAt: Date;
  entityType: RequestTarget | null;
  entityId: number | null;
  /** The record, when it is still published. */
  target: ReportTarget | null;
  mine: boolean;
  voted: boolean;
  canVote: boolean;
}

export interface Viewer {
  id: string;
  admin: boolean;
}

const summaryColumns = {
  id: requests.id,
  kind: requests.kind,
  visibility: requests.visibility,
  status: requests.status,
  hidden: requests.hidden,
  title: requests.title,
  voteCount: requests.voteCount,
  createdAt: requests.createdAt,
  userId: requests.userId,
  nickname: profiles.displayName,
  hasAnswer: sql<number>`${requests.adminNote} is not null`,
};

interface SummaryRow {
  id: number;
  kind: RequestKind;
  visibility: RequestVisibility;
  status: RequestStatus;
  hidden: boolean;
  title: string;
  voteCount: number;
  createdAt: Date;
  userId: string | null;
  nickname: string | null;
  hasAnswer: number | boolean;
}

function toSummary(row: SummaryRow): RequestSummary {
  return {
    id: row.id,
    kind: row.kind,
    visibility: row.visibility,
    status: row.status,
    hidden: row.hidden,
    title: row.title,
    voteCount: row.voteCount,
    createdAt: row.createdAt,
    author: row.userId ? { id: row.userId, nickname: row.nickname ?? null } : null,
    hasAnswer: Boolean(row.hasAnswer),
  };
}

/** On the board: public and not taken off by an admin. */
export function onBoard(row: { visibility: RequestVisibility; hidden: boolean }): boolean {
  return row.visibility === 'public' && !row.hidden;
}

/** Whether this viewer may see the request at all. */
export function canSee(
  row: { visibility: RequestVisibility; hidden: boolean; userId: string | null },
  viewer: Viewer | null,
): boolean {
  if (onBoard(row)) return true;
  return viewer !== null && (viewer.admin || (row.userId !== null && row.userId === viewer.id));
}

/** One request, or null when it doesn't exist or this viewer may not see it. */
export async function getRequest(
  db: Db,
  lang: Lang,
  id: number,
  viewer: Viewer | null,
): Promise<RequestView | null> {
  const [row] = await db
    .select({
      ...summaryColumns,
      body: requests.body,
      field: requests.field,
      proposedValue: requests.proposedValue,
      sourceUrl: requests.sourceUrl,
      pagePath: requests.pagePath,
      lang: requests.lang,
      adminNote: requests.adminNote,
      updatedAt: requests.updatedAt,
      entityType: requests.entityType,
      entityId: requests.entityId,
    })
    .from(requests)
    .leftJoin(profiles, eq(profiles.userId, requests.userId))
    .where(eq(requests.id, id))
    .limit(1);
  if (!row || !canSee(row, viewer)) return null;
  const mine = viewer !== null && row.userId === viewer.id;
  const [target, voted] = await Promise.all([
    row.entityType !== null && row.entityId !== null
      ? findReportTarget(db, lang, row.entityType, row.entityId)
      : null,
    viewer && onBoard(row)
      ? db
          .select({ id: requestVotes.requestId })
          .from(requestVotes)
          .where(and(eq(requestVotes.userId, viewer.id), eq(requestVotes.requestId, id)))
          .limit(1)
          .then((rows) => rows.length > 0)
      : false,
  ]);
  return {
    ...toSummary(row),
    body: row.body,
    field: row.field,
    proposedValue: row.proposedValue,
    sourceUrl: row.sourceUrl,
    pagePath: row.pagePath,
    lang: row.lang,
    adminNote: row.adminNote,
    updatedAt: row.updatedAt,
    entityType: row.entityType,
    entityId: row.entityId,
    target,
    mine,
    voted,
    canVote: onBoard(row) && !mine,
  };
}

export type BoardSort = 'top' | 'new';

export interface BoardPage {
  items: (RequestSummary & { voted: boolean; mine: boolean })[];
  more: boolean;
}

export interface BoardOptions {
  sort: BoardSort;
  kind: RequestKind | null;
  page: number;
}

/** The board's one query: public, not hidden, most votes or newest first (requests_board_*_idx). */
export function boardQuery(db: Db, options: BoardOptions) {
  const where: SQL[] = [eq(requests.visibility, 'public'), eq(requests.hidden, false)];
  if (options.kind) where.push(eq(requests.kind, options.kind));
  const order =
    options.sort === 'top'
      ? [desc(requests.voteCount), desc(requests.createdAt)]
      : [desc(requests.createdAt)];
  const page = Math.max(0, Math.min(options.page, 50));
  return db
    .select(summaryColumns)
    .from(requests)
    .leftJoin(profiles, eq(profiles.userId, requests.userId))
    .where(and(...where))
    .orderBy(...order)
    .limit(BOARD_PAGE + 1)
    .offset(page * BOARD_PAGE);
}

/** A student's own requests, newest first (requests_user_created_idx). */
export function mineQuery(db: Db, userId: string) {
  return db
    .select(summaryColumns)
    .from(requests)
    .leftJoin(profiles, eq(profiles.userId, requests.userId))
    .where(eq(requests.userId, userId))
    .orderBy(desc(requests.createdAt))
    .limit(MINE_LIMIT);
}

/** The public board, most votes (or newest) first, with this viewer's votes. */
export async function listBoard(
  db: Db,
  options: BoardOptions,
  viewerId: string | null,
): Promise<BoardPage> {
  const rows = await boardQuery(db, options);
  const shown = rows.slice(0, BOARD_PAGE);
  const voted = new Set<number>();
  if (viewerId && shown.length > 0) {
    const mine = await db
      .select({ id: requestVotes.requestId })
      .from(requestVotes)
      .where(
        and(
          eq(requestVotes.userId, viewerId),
          inArray(
            requestVotes.requestId,
            shown.map((r) => r.id),
          ),
        ),
      );
    for (const v of mine) voted.add(v.id);
  }
  return {
    items: shown.map((r) => ({
      ...toSummary(r),
      voted: voted.has(r.id),
      mine: viewerId !== null && r.userId === viewerId,
    })),
    more: rows.length > BOARD_PAGE,
  };
}

export async function listMine(db: Db, userId: string): Promise<RequestSummary[]> {
  return (await mineQuery(db, userId)).map(toSummary);
}

// ---------------------------------------------------------------------------
// Votes
// ---------------------------------------------------------------------------

/** "I want this too": one vote per student, on public requests other than their own. */
export async function voteRequest(
  db: Db,
  userId: string,
  requestId: number,
  on: boolean,
): Promise<{ ok: true; count: number } | { ok: false; error: 'notFound' | 'own' }> {
  const [row] = await db
    .select({
      userId: requests.userId,
      visibility: requests.visibility,
      hidden: requests.hidden,
    })
    .from(requests)
    .where(eq(requests.id, requestId))
    .limit(1);
  if (!row || !onBoard(row)) return { ok: false, error: 'notFound' };
  if (row.userId === userId) return { ok: false, error: 'own' };
  if (on) {
    await db.insert(requestVotes).values({ userId, requestId }).onConflictDoNothing();
  } else {
    await db
      .delete(requestVotes)
      .where(and(eq(requestVotes.userId, userId), eq(requestVotes.requestId, requestId)));
  }
  // Recount rather than +1/−1, so a double click can't drift the number.
  const [count] = await db
    .select({ n: sql<number>`count(*)` })
    .from(requestVotes)
    .where(eq(requestVotes.requestId, requestId));
  const n = Number(count?.n ?? 0);
  await db.update(requests).set({ voteCount: n }).where(eq(requests.id, requestId));
  return { ok: true, count: n };
}
