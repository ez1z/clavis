/**
 * The admin queues (SPEC): requests (which replaced mistake reports), reported posts, and "Studies
 * here" badge requests. Every decision is written to the audit log in the
 * same batch.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Lang, Translate } from '../../i18n/index.ts';
import type { Db } from '../db/client.ts';
import {
  pathwayColleges,
  profiles,
  programs,
  replies,
  reports,
  requests,
  scholarships,
  threads,
  universities,
  user,
  userBadges,
} from '../db/schema.ts';
import {
  REQUEST_STATUSES,
  type EntityType,
  type RequestField,
  type RequestKind,
  type RequestStatus,
  type RequestVisibility,
} from '../db/values.ts';
import { authorName, cleanText } from '../discussions.ts';
import { NOTE_MAX } from '../requests.ts';
import { threadPath } from '../discussions-view.ts';
import { auditInsert, diffOf } from './audit.ts';
import { runBatch } from './record-type.ts';

// ---------------------------------------------------------------------------
// Requests (they replaced the old mistake reports)
// ---------------------------------------------------------------------------

const ADMIN_TYPE_OF: Partial<Record<EntityType, string>> = {
  university: 'universities',
  college: 'colleges',
  program: 'programs',
  scholarship: 'scholarships',
};

async function namesOf(db: Db, type: EntityType, ids: number[]) {
  if (ids.length === 0)
    return new Map<number, { name: string; slug: string; published: boolean }>();
  const table =
    type === 'university'
      ? universities
      : type === 'college'
        ? pathwayColleges
        : type === 'program'
          ? programs
          : type === 'scholarship'
            ? scholarships
            : null;
  if (!table) return new Map();
  const rows = await db
    .select({ id: table.id, name: table.name, slug: table.slug, published: table.published })
    .from(table)
    .where(inArray(table.id, ids));
  return new Map(rows.map((r) => [r.id, r]));
}

const PUBLIC_PREFIX: Partial<Record<EntityType, string>> = {
  university: 'universities',
  college: 'colleges',
  program: 'programs',
  scholarship: 'scholarships',
};

export type RequestQueueFilter = 'open' | 'done' | 'declined' | 'all';

export interface RequestQueueItem {
  id: number;
  kind: RequestKind;
  visibility: RequestVisibility;
  status: RequestStatus;
  hidden: boolean;
  title: string;
  body: string;
  field: RequestField | null;
  proposedValue: string | null;
  sourceUrl: string | null;
  pagePath: string | null;
  lang: Lang;
  adminNote: string | null;
  voteCount: number;
  createdAt: Date;
  /** "Nickname" or "Student 4821"; null for rows from the old mistake reports. */
  author: string | null;
  /** The record's English name, if it still exists. */
  name: string | null;
  adminPath: string | null;
  publicPath: string | null;
}

const QUEUE_STATUSES: Record<RequestQueueFilter, RequestStatus[] | null> = {
  open: ['new', 'in_progress'],
  done: ['done'],
  declined: ['declined'],
  all: null,
};

/**
 * Requests for the admin queue. Open ones oldest first (so nothing waits too
 * long), closed ones newest first. Uses requests_status_idx.
 */
export async function requestQueue(
  db: Db,
  t: Translate,
  lang: Lang,
  options: { filter: RequestQueueFilter; kind: RequestKind | null },
): Promise<RequestQueueItem[]> {
  const statuses = QUEUE_STATUSES[options.filter];
  const where = [
    statuses ? inArray(requests.status, statuses) : undefined,
    options.kind ? eq(requests.kind, options.kind) : undefined,
  ].filter((c) => c !== undefined);
  const rows = await db
    .select({
      request: requests,
      nickname: profiles.displayName,
    })
    .from(requests)
    .leftJoin(profiles, eq(profiles.userId, requests.userId))
    .where(where.length > 0 ? and(...where) : undefined)
    .orderBy(options.filter === 'open' ? asc(requests.createdAt) : desc(requests.createdAt))
    .limit(200);
  const byType = new Map<EntityType, number[]>();
  for (const { request: r } of rows) {
    if (r.entityType && r.entityId !== null) {
      byType.set(r.entityType, [...(byType.get(r.entityType) ?? []), r.entityId]);
    }
  }
  const names = new Map<string, { name: string; slug: string; published: boolean }>();
  for (const [type, ids] of byType) {
    for (const [id, row] of await namesOf(db, type, ids)) names.set(`${type}:${id}`, row);
  }
  return rows.map(({ request: r, nickname }) => {
    const found = r.entityType ? names.get(`${r.entityType}:${r.entityId}`) : undefined;
    const adminType = r.entityType ? ADMIN_TYPE_OF[r.entityType] : undefined;
    const prefix = r.entityType ? PUBLIC_PREFIX[r.entityType] : undefined;
    return {
      id: r.id,
      kind: r.kind,
      visibility: r.visibility,
      status: r.status,
      hidden: r.hidden,
      title: r.title,
      body: r.body,
      field: r.field,
      proposedValue: r.proposedValue,
      sourceUrl: r.sourceUrl,
      pagePath: r.pagePath,
      lang: r.lang,
      adminNote: r.adminNote,
      voteCount: r.voteCount,
      createdAt: r.createdAt,
      author: r.userId ? authorName(t, { id: r.userId, nickname: nickname ?? null }) : null,
      name: found?.name ?? null,
      adminPath: found && adminType ? `/admin/${adminType}/${r.entityId}` : null,
      publicPath: found?.published && prefix ? `/${lang}/${prefix}/${found.slug}` : null,
    };
  });
}

export const requestDecisionSchema = z.object({
  id: z.coerce.number().int().positive().max(2_147_483_647),
  status: z.enum(REQUEST_STATUSES),
  hidden: z
    .union([z.literal('1'), z.literal('0'), z.boolean()])
    .optional()
    .transform((v) => v === true || v === '1'),
  adminNote: z
    .string()
    .max(NOTE_MAX * 2)
    .optional()
    .transform((s) => cleanText(s ?? ''))
    .pipe(z.string().max(NOTE_MAX))
    .transform((s) => (s.length > 0 ? s : null)),
});
export type RequestDecision = z.output<typeof requestDecisionSchema>;

/** Status, answer and board visibility of one request, with an audit row. */
export async function decideRequest(
  db: Db,
  adminId: string,
  decision: RequestDecision,
  now: Date = new Date(),
): Promise<boolean> {
  const [before] = await db
    .select({
      status: requests.status,
      hidden: requests.hidden,
      adminNote: requests.adminNote,
    })
    .from(requests)
    .where(eq(requests.id, decision.id));
  if (!before) return false;
  const after = {
    status: decision.status,
    hidden: decision.hidden,
    adminNote: decision.adminNote,
  };
  const diff = diffOf(before, after);
  if (Object.keys(diff).length === 0) return true;
  await runBatch(db, [
    db
      .update(requests)
      .set({ ...after, updatedAt: now })
      .where(eq(requests.id, decision.id)),
    auditInsert(db, {
      adminId,
      action: 'update',
      entityType: 'request',
      entityId: decision.id,
      diff,
    }),
  ]);
  return true;
}

// ---------------------------------------------------------------------------
// Reported posts
// ---------------------------------------------------------------------------

export interface ReportedPost {
  targetType: 'thread' | 'reply';
  targetId: number;
  hidden: boolean;
  body: string;
  /** The thread's title (for a reply, the thread it is in). */
  threadTitle: string;
  threadPath: string;
  author: string;
  reports: number;
  reasons: string[];
}

/** Posts with reports no admin has reviewed, and every hidden post. Oldest first. */
export async function reportedPosts(db: Db, lang: Lang, t: Translate): Promise<ReportedPost[]> {
  const pending = await db
    .select({
      targetType: reports.targetType,
      targetId: reports.targetId,
      n: sql<number>`count(*)`,
      reasons: sql<string>`group_concat(${reports.reason}, char(31))`,
      first: sql<number>`min(${reports.createdAt})`,
    })
    .from(reports)
    .where(eq(reports.reviewed, false))
    .groupBy(reports.targetType, reports.targetId)
    .orderBy(sql`min(${reports.createdAt})`)
    .limit(200);

  const threadIds = pending.filter((p) => p.targetType === 'thread').map((p) => p.targetId);
  const replyIds = pending.filter((p) => p.targetType === 'reply').map((p) => p.targetId);

  const [hiddenThreads, hiddenReplies] = await Promise.all([
    db.select({ id: threads.id }).from(threads).where(eq(threads.status, 'hidden')).limit(200),
    db.select({ id: replies.id }).from(replies).where(eq(replies.status, 'hidden')).limit(200),
  ]);
  const allThreads = [...new Set([...threadIds, ...hiddenThreads.map((r) => r.id)])];
  const allReplies = [...new Set([...replyIds, ...hiddenReplies.map((r) => r.id)])];

  const replyRows = allReplies.length
    ? await db
        .select({
          id: replies.id,
          body: replies.body,
          status: replies.status,
          threadId: replies.threadId,
          authorId: replies.authorId,
          nickname: profiles.displayName,
        })
        .from(replies)
        .leftJoin(profiles, eq(profiles.userId, replies.authorId))
        .where(inArray(replies.id, allReplies))
    : [];
  const threadRows = await db
    .select({
      id: threads.id,
      title: threads.title,
      body: threads.body,
      status: threads.status,
      topic: threads.topicSlug,
      authorId: threads.authorId,
      nickname: profiles.displayName,
    })
    .from(threads)
    .leftJoin(profiles, eq(profiles.userId, threads.authorId))
    .where(inArray(threads.id, [...new Set([...allThreads, ...replyRows.map((r) => r.threadId)])]));
  const threadById = new Map(threadRows.map((r) => [r.id, r]));
  const counts = new Map(pending.map((p) => [`${p.targetType}:${p.targetId}`, p]));

  const out: ReportedPost[] = [];
  for (const id of allThreads) {
    const th = threadById.get(id);
    if (!th) continue;
    const c = counts.get(`thread:${id}`);
    out.push({
      targetType: 'thread',
      targetId: id,
      hidden: th.status === 'hidden',
      body: th.body,
      threadTitle: th.title,
      threadPath: threadPath(lang, th.topic, th.id),
      author: authorName(t, { id: th.authorId, nickname: th.nickname }),
      reports: Number(c?.n ?? 0),
      reasons: c?.reasons ? c.reasons.split('\u001f') : [],
    });
  }
  for (const r of replyRows) {
    const th = threadById.get(r.threadId);
    if (!th) continue;
    const c = counts.get(`reply:${r.id}`);
    out.push({
      targetType: 'reply',
      targetId: r.id,
      hidden: r.status === 'hidden',
      body: r.body,
      threadTitle: th.title,
      threadPath: threadPath(lang, th.topic, th.id),
      author: authorName(t, { id: r.authorId, nickname: r.nickname }),
      reports: Number(c?.n ?? 0),
      reasons: c?.reasons ? c.reasons.split('\u001f') : [],
    });
  }
  return out;
}

export type PostDecision = 'restore' | 'hide' | 'delete';

export async function decidePost(
  db: Db,
  adminId: string,
  targetType: 'thread' | 'reply',
  targetId: number,
  decision: PostDecision,
): Promise<boolean> {
  const table = targetType === 'thread' ? threads : replies;
  const [row] = await db.select({ id: table.id }).from(table).where(eq(table.id, targetId));
  if (!row) return false;
  const ofTarget = and(eq(reports.targetType, targetType), eq(reports.targetId, targetId));
  const audit = auditInsert(db, {
    adminId,
    action: decision === 'restore' ? 'restore' : decision === 'hide' ? 'hide' : 'delete',
    entityType: targetType,
    entityId: targetId,
  });

  if (decision === 'restore') {
    await runBatch(db, [
      db.update(table).set({ status: 'open' }).where(eq(table.id, targetId)),
      db.update(reports).set({ reviewed: true }).where(ofTarget),
      audit,
    ]);
  } else if (decision === 'hide') {
    await runBatch(db, [
      db.update(table).set({ status: 'hidden' }).where(eq(table.id, targetId)),
      db.update(reports).set({ reviewed: true }).where(ofTarget),
      ...(targetType === 'reply'
        ? [
            db
              .update(threads)
              .set({ helpedReplyId: null })
              .where(eq(threads.helpedReplyId, targetId)),
          ]
        : []),
      audit,
    ]);
  } else {
    const replyIds =
      targetType === 'thread'
        ? (
            await db.select({ id: replies.id }).from(replies).where(eq(replies.threadId, targetId))
          ).map((r) => r.id)
        : [];
    await runBatch(db, [
      db.delete(reports).where(ofTarget),
      ...(replyIds.length
        ? [
            db
              .delete(reports)
              .where(and(eq(reports.targetType, 'reply'), inArray(reports.targetId, replyIds))),
          ]
        : []),
      ...(targetType === 'reply'
        ? [
            db
              .update(threads)
              .set({ helpedReplyId: null })
              .where(eq(threads.helpedReplyId, targetId)),
            db
              .update(threads)
              .set({ replyCount: sql`max(${threads.replyCount} - 1, 0)` })
              .where(
                eq(
                  threads.id,
                  sql`(select ${replies.threadId} from ${replies} where ${replies.id} = ${targetId})`,
                ),
              ),
          ]
        : []),
      db.delete(table).where(eq(table.id, targetId)),
      audit,
    ]);
  }
  return true;
}

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------

export interface BadgeView {
  id: number;
  type: 'studies_here' | 'team';
  userId: string;
  who: string;
  email: string;
  university: string | null;
  note: string | null;
  createdAt: Date;
  verifiedAt: Date | null;
}

async function badgeRows(db: Db, t: Translate, pending: boolean): Promise<BadgeView[]> {
  const rows = await db
    .select({
      id: userBadges.id,
      type: userBadges.type,
      userId: userBadges.userId,
      email: user.email,
      nickname: profiles.displayName,
      university: universities.name,
      note: userBadges.note,
      createdAt: userBadges.createdAt,
      verifiedAt: userBadges.verifiedAt,
    })
    .from(userBadges)
    .innerJoin(user, eq(user.id, userBadges.userId))
    .leftJoin(profiles, eq(profiles.userId, userBadges.userId))
    .leftJoin(universities, eq(universities.id, userBadges.universityId))
    .where(pending ? isNull(userBadges.verifiedAt) : isNotNull(userBadges.verifiedAt))
    .orderBy(pending ? asc(userBadges.createdAt) : desc(userBadges.verifiedAt))
    .limit(200);
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    userId: r.userId,
    who: authorName(t, { id: r.userId, nickname: r.nickname }),
    email: r.email,
    university: r.university,
    note: r.note,
    createdAt: r.createdAt,
    verifiedAt: r.verifiedAt,
  }));
}

export const pendingBadges = (db: Db, t: Translate) => badgeRows(db, t, true);
export const verifiedBadges = (db: Db, t: Translate) => badgeRows(db, t, false);

export async function decideBadge(
  db: Db,
  adminId: string,
  id: number,
  decision: 'approve' | 'reject' | 'revoke',
): Promise<boolean> {
  const [row] = await db
    .select({ id: userBadges.id })
    .from(userBadges)
    .where(eq(userBadges.id, id));
  if (!row) return false;
  const audit = auditInsert(db, {
    adminId,
    action: decision === 'approve' ? 'approve' : decision === 'reject' ? 'reject' : 'revoke',
    entityType: 'badge',
    entityId: id,
  });
  await runBatch(db, [
    decision === 'approve'
      ? db
          .update(userBadges)
          .set({ verifiedBy: adminId, verifiedAt: new Date() })
          .where(and(eq(userBadges.id, id), isNull(userBadges.verifiedAt)))
      : db.delete(userBadges).where(eq(userBadges.id, id)),
    audit,
  ]);
  return true;
}

/** "Clavis team" badge for the account with this email. */
export async function grantTeamBadge(
  db: Db,
  adminId: string,
  email: string,
): Promise<'ok' | 'noUser' | 'already'> {
  const [target] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email.trim().toLowerCase()))
    .limit(1);
  if (!target) return 'noUser';
  const [existing] = await db
    .select({ id: userBadges.id })
    .from(userBadges)
    .where(and(eq(userBadges.userId, target.id), eq(userBadges.type, 'team')))
    .limit(1);
  if (existing) return 'already';
  await runBatch(db, [
    db.insert(userBadges).values({
      userId: target.id,
      type: 'team',
      verifiedBy: adminId,
      verifiedAt: new Date(),
    }),
    auditInsert(db, {
      adminId,
      action: 'grant',
      entityType: 'badge',
      entityId: `team:${target.id}`,
    }),
  ]);
  return 'ok';
}

/** Counts for the overview page. */
export async function queueCounts(db: Db) {
  const [newRequests, posts, badges] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)` })
      .from(requests)
      .where(eq(requests.status, 'new')),
    db
      .select({
        n: sql<number>`count(distinct ${reports.targetType} || ':' || ${reports.targetId})`,
      })
      .from(reports)
      .where(eq(reports.reviewed, false)),
    db
      .select({ n: sql<number>`count(*)` })
      .from(userBadges)
      .where(isNull(userBadges.verifiedAt)),
  ]);
  return {
    requests: Number(newRequests[0]?.n ?? 0),
    posts: Number(posts[0]?.n ?? 0),
    badges: Number(badges[0]?.n ?? 0),
  };
}
