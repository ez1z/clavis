/**
 * Bot messages Clavis sends on its own, besides deadline reminders
 * (docs/superpowers/specs/2026-12-18-telegram-bot-design.md):
 *
 * - Reply alerts (opt-in, `profiles.notify_replies`): someone answered my
 *   question; my answer was marked "Helped me".
 * - Admin alerts: a new reported post, reported mistake or badge request,
 *   to every admin who has Telegram linked.
 * - Change digest (opt-in, `profiles.notify_changes`): once a day, what
 *   changed in records the student saved or tracks, read from the admin
 *   audit log. Facts only: Ministry status, deadline, tuition, coverage,
 *   open to students from Turkmenistan, taken off the site.
 *
 * Callers run these after the response (waitUntil) or from the cron, and log
 * what fails; only the admin and digest loops catch per message.
 */
import { and, eq, gt, inArray, lte, or } from 'drizzle-orm';
import { isLang, type Lang } from '../../i18n/config.ts';
import { getTranslations, type Translate } from '../../i18n/index.ts';
import { queueCounts } from '../admin/queues.ts';
import type { Db } from '../db/client.ts';
import {
  account,
  auditLog,
  pathways,
  profiles,
  programs,
  replies,
  savedItems,
  scholarships,
  settings,
  threads,
  trackerItems,
  universities,
  user,
} from '../db/schema.ts';
import { loadTexts } from '../db/queries.ts';
import { threadPath } from '../discussions-view.ts';
import { formatDate } from '../format.ts';
import type { TelegramSender } from '../telegram-bot.ts';
import { appUrl } from './context.ts';

/** Reply alerts quote at most this much of the reply. */
export const EXCERPT_MAX = 300;

interface Recipient {
  telegramId: string;
  lang: Lang;
}

/** The Telegram id and language of a user who turned an alert on; null otherwise. */
async function recipient(
  db: Db,
  userId: string,
  pref: 'notifyReplies' | 'notifyChanges',
): Promise<Recipient | null> {
  const row = await db
    .select({ telegramId: account.accountId, lang: profiles.preferredLang, on: profiles[pref] })
    .from(profiles)
    .innerJoin(
      account,
      and(eq(account.userId, profiles.userId), eq(account.providerId, 'telegram')),
    )
    .where(eq(profiles.userId, userId))
    .get();
  if (!row?.on) return null;
  return { telegramId: row.telegramId, lang: isLang(row.lang) ? row.lang : 'tk' };
}

export function excerpt(text: string, max = EXCERPT_MAX): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

function openThreadButton(t: Translate, siteUrl: string, lang: Lang, topic: string, id: number) {
  return [
    [{ text: t('bot.reply.open'), web_app: { url: appUrl(siteUrl, threadPath(lang, topic, id)) } }],
  ];
}

/** "New answer to your question", unless the asker answered themselves. */
export async function notifyReply(
  db: Db,
  send: TelegramSender,
  siteUrl: string,
  replyId: number,
): Promise<boolean> {
  const row = await db
    .select({
      threadId: threads.id,
      title: threads.title,
      topic: threads.topicSlug,
      askerId: threads.authorId,
      replierId: replies.authorId,
      body: replies.body,
    })
    .from(replies)
    .innerJoin(threads, eq(threads.id, replies.threadId))
    .where(and(eq(replies.id, replyId), eq(replies.status, 'open'), eq(threads.status, 'open')))
    .get();
  if (!row || row.askerId === row.replierId) return false;
  const to = await recipient(db, row.askerId, 'notifyReplies');
  if (!to) return false;
  const t = getTranslations(to.lang);
  const text = [
    t('bot.reply.new', { title: row.title, excerpt: excerpt(row.body) }),
    '',
    t('bot.alerts.why'),
  ].join('\n');
  await send(to.telegramId, text, {
    buttons: openThreadButton(t, siteUrl, to.lang, row.topic, row.threadId),
  });
  return true;
}

/** "Your answer helped", to the reply's author (never to the asker themselves). */
export async function notifyHelped(
  db: Db,
  send: TelegramSender,
  siteUrl: string,
  replyId: number,
): Promise<boolean> {
  const row = await db
    .select({
      threadId: threads.id,
      title: threads.title,
      topic: threads.topicSlug,
      askerId: threads.authorId,
      replierId: replies.authorId,
    })
    .from(replies)
    .innerJoin(threads, eq(threads.id, replies.threadId))
    .where(and(eq(replies.id, replyId), eq(threads.helpedReplyId, replyId)))
    .get();
  if (!row || row.askerId === row.replierId) return false;
  const to = await recipient(db, row.replierId, 'notifyReplies');
  if (!to) return false;
  const t = getTranslations(to.lang);
  const text = [t('bot.reply.helped', { title: row.title }), '', t('bot.alerts.why')].join('\n');
  await send(to.telegramId, text, {
    buttons: openThreadButton(t, siteUrl, to.lang, row.topic, row.threadId),
  });
  return true;
}

// ---------------------------------------------------------------------------
// Admin alerts
// ---------------------------------------------------------------------------

export type AdminAlert = 'report' | 'mistake' | 'badge';

const ADMIN_QUEUE: Record<
  AdminAlert,
  {
    key: 'bot.admin.report' | 'bot.admin.mistake' | 'bot.admin.badge';
    path: string;
    count: 'posts' | 'mistakes' | 'badges';
  }
> = {
  report: { key: 'bot.admin.report', path: '/admin/reports', count: 'posts' },
  mistake: { key: 'bot.admin.mistake', path: '/admin/mistakes', count: 'mistakes' },
  badge: { key: 'bot.admin.badge', path: '/admin/badges', count: 'badges' },
};

/** One short message per admin with Telegram linked, with how many wait in that queue. */
export async function notifyAdmins(
  db: Db,
  send: TelegramSender,
  siteUrl: string,
  kind: AdminAlert,
): Promise<number> {
  const admins = await db
    .select({ telegramId: account.accountId, lang: profiles.preferredLang })
    .from(user)
    .innerJoin(account, and(eq(account.userId, user.id), eq(account.providerId, 'telegram')))
    .leftJoin(profiles, eq(profiles.userId, user.id))
    .where(eq(user.role, 'admin'));
  if (admins.length === 0) return 0;
  const queue = ADMIN_QUEUE[kind];
  const n = (await queueCounts(db))[queue.count];
  let sent = 0;
  for (const admin of admins) {
    const t = getTranslations(isLang(admin.lang) ? admin.lang : 'tk');
    try {
      await send(admin.telegramId, t(queue.key, { n }), {
        buttons: [[{ text: t('bot.admin.open'), url: `${siteUrl}${queue.path}` }]],
      });
      sent++;
    } catch (error) {
      console.error(`[clavis bot] admin alert: ${String(error)}`);
    }
  }
  return sent;
}

// ---------------------------------------------------------------------------
// Change digest
// ---------------------------------------------------------------------------

/** `settings` key: audit rows up to this time (ms) have been looked at. */
export const WATCH_SINCE_KEY = 'bot_watch_since';

type EntityType = 'university' | 'program' | 'scholarship';

export type Change =
  | { kind: 'ministry'; value: string }
  | { kind: 'deadline'; value: string | null }
  | { kind: 'tuition' }
  | { kind: 'coverage' }
  | { kind: 'openToTurkmen'; value: string }
  | { kind: 'unpublished' };

const after = (pair: unknown): unknown => (Array.isArray(pair) ? pair[1] : undefined);
const before = (pair: unknown): unknown => (Array.isArray(pair) ? pair[0] : undefined);
const str = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** The changes a student cares about in one admin edit's diff (`{ field: [before, after] }`). */
export function changesOf(type: EntityType, diff: Record<string, unknown> | null): Change[] {
  if (!diff) return [];
  const out: Change[] = [];
  const published = diff['published'];
  if (published !== undefined && Boolean(before(published)) && !after(published)) {
    return [{ kind: 'unpublished' }];
  }
  if (type === 'university' && diff['ministry_status']) {
    const value = str(after(diff['ministry_status']));
    if (value) out.push({ kind: 'ministry', value });
  }
  if (type === 'program') {
    if (diff['application_deadline'])
      out.push({ kind: 'deadline', value: str(after(diff['application_deadline'])) });
    if (diff['tuition_amount'] || diff['tuition_currency'] || diff['tuition_per_year_usd'])
      out.push({ kind: 'tuition' });
  }
  if (type === 'scholarship') {
    if (diff['deadline'] || diff['rolling'])
      out.push({ kind: 'deadline', value: str(after(diff['deadline'])) });
    if (diff['coverage'] || diff['covers'] || diff['amount_text']) out.push({ kind: 'coverage' });
    if (diff['open_to_turkmen']) {
      const value = str(after(diff['open_to_turkmen']));
      if (value) out.push({ kind: 'openToTurkmen', value });
    }
  }
  return out;
}

export function changeLine(t: Translate, lang: Lang, change: Change): string {
  switch (change.kind) {
    case 'ministry':
      return t('bot.changes.ministry', {
        value: t(`ministry.${change.value}` as 'ministry.approved'),
      });
    case 'deadline':
      return change.value
        ? t('bot.changes.deadline', { date: formatDate(lang, change.value) })
        : t('deadline.notConfirmed');
    case 'tuition':
      return t('bot.changes.tuition');
    case 'coverage':
      return t('bot.changes.coverage');
    case 'openToTurkmen':
      return t('bot.changes.openToTurkmen', {
        value: t(`admin.tri.${change.value}` as 'admin.tri.yes'),
      });
    case 'unpublished':
      return t('bot.changes.unpublished');
  }
}

const key = (type: EntityType, id: number) => `${type}:${id}`;

/** Who saved or tracks each changed record: entity key → user ids. */
async function watchersOf(
  db: Db,
  ids: Record<EntityType, number[]>,
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  const add = (k: string, userId: string) => {
    const set = out.get(k) ?? new Set<string>();
    set.add(userId);
    out.set(k, set);
  };

  for (const type of ['university', 'program', 'scholarship'] as const) {
    if (ids[type].length === 0) continue;
    const saved = await db
      .select({ userId: savedItems.userId, id: savedItems.itemId })
      .from(savedItems)
      .where(and(eq(savedItems.itemType, type), inArray(savedItems.itemId, ids[type])));
    for (const row of saved) add(key(type, row.id), row.userId);
  }
  if (ids.program.length > 0) {
    const tracked = await db
      .select({ userId: trackerItems.userId, id: trackerItems.programId })
      .from(trackerItems)
      .where(inArray(trackerItems.programId, ids.program));
    for (const row of tracked) if (row.id !== null) add(key('program', row.id), row.userId);
    // A tracked path: both its pre-year and its bachelor's count.
    const paths = await db
      .select({
        userId: trackerItems.userId,
        from: pathways.fromProgramId,
        to: pathways.toProgramId,
      })
      .from(trackerItems)
      .innerJoin(pathways, eq(pathways.id, trackerItems.pathwayId))
      .where(
        or(
          inArray(pathways.fromProgramId, ids.program),
          inArray(pathways.toProgramId, ids.program),
        ),
      );
    for (const row of paths) {
      if (ids.program.includes(row.from)) add(key('program', row.from), row.userId);
      if (ids.program.includes(row.to)) add(key('program', row.to), row.userId);
    }
  }
  if (ids.scholarship.length > 0) {
    const tracked = await db
      .select({ userId: trackerItems.userId, id: trackerItems.scholarshipId })
      .from(trackerItems)
      .where(inArray(trackerItems.scholarshipId, ids.scholarship));
    for (const row of tracked) if (row.id !== null) add(key('scholarship', row.id), row.userId);
  }
  if (ids.university.length > 0) {
    // A university's Ministry status matters to everyone with one of its programs.
    const viaPrograms = await db
      .select({ userId: trackerItems.userId, id: programs.universityId })
      .from(trackerItems)
      .innerJoin(programs, eq(programs.id, trackerItems.programId))
      .where(inArray(programs.universityId, ids.university));
    for (const row of viaPrograms) if (row.id !== null) add(key('university', row.id), row.userId);
  }
  return out;
}

async function recordsOf(
  db: Db,
  ids: Record<EntityType, number[]>,
): Promise<Map<string, { slug: string; name: string }>> {
  const out = new Map<string, { slug: string; name: string }>();
  const tables = {
    university: universities,
    program: programs,
    scholarship: scholarships,
  } as const;
  for (const type of ['university', 'program', 'scholarship'] as const) {
    if (ids[type].length === 0) continue;
    const table = tables[type];
    const rows = await db
      .select({ id: table.id, slug: table.slug, name: table.name })
      .from(table)
      .where(inArray(table.id, ids[type]));
    for (const row of rows) out.set(key(type, row.id), { slug: row.slug, name: row.name });
  }
  return out;
}

const PATH_OF: Record<EntityType, string> = {
  university: 'universities',
  program: 'programs',
  scholarship: 'scholarships',
};

export interface DigestRun {
  /** Students sent a digest. */
  sent: number;
  failed: number;
}

/**
 * Once a day (with the reminder cron): what changed since the last run, to
 * every student who saved or tracks it and turned change alerts on. The first
 * run only sets the starting point, so nobody gets a flood of old edits.
 */
export async function runWatchDigest(deps: {
  db: Db;
  telegram: TelegramSender;
  siteUrl: string;
  now?: Date;
}): Promise<DigestRun> {
  const { db, siteUrl } = deps;
  const now = (deps.now ?? new Date()).getTime();
  const run: DigestRun = { sent: 0, failed: 0 };

  const stored = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, WATCH_SINCE_KEY))
    .get();
  const setSince = () =>
    db
      .insert(settings)
      .values({ key: WATCH_SINCE_KEY, value: String(now) })
      .onConflictDoUpdate({ target: settings.key, set: { value: String(now) } });
  const since = Number(stored?.value);
  if (!stored || !Number.isFinite(since)) {
    await setSince();
    return run;
  }

  const rows = await db
    .select({ type: auditLog.entityType, id: auditLog.entityId, diff: auditLog.diff })
    .from(auditLog)
    .where(
      and(
        gt(auditLog.createdAt, new Date(since)),
        lte(auditLog.createdAt, new Date(now)),
        eq(auditLog.action, 'update'),
        inArray(auditLog.entityType, ['university', 'program', 'scholarship']),
      ),
    )
    .orderBy(auditLog.createdAt, auditLog.id);
  await setSince();

  // Latest change of each kind per record.
  const changes = new Map<string, Map<Change['kind'], Change>>();
  const ids: Record<EntityType, number[]> = { university: [], program: [], scholarship: [] };
  for (const row of rows) {
    const type = row.type as EntityType;
    const id = Number(row.id);
    if (!Number.isInteger(id)) continue;
    const found = changesOf(type, row.diff);
    if (found.length === 0) continue;
    const k = key(type, id);
    const byKind = changes.get(k) ?? new Map<Change['kind'], Change>();
    for (const change of found) byKind.set(change.kind, change);
    changes.set(k, byKind);
    if (!ids[type].includes(id)) ids[type].push(id);
  }
  if (changes.size === 0) return run;

  const watchers = await watchersOf(db, ids);
  const byUser = new Map<string, string[]>();
  for (const [k, users] of watchers) {
    if (!changes.has(k)) continue;
    for (const userId of users) byUser.set(userId, [...(byUser.get(userId) ?? []), k]);
  }
  if (byUser.size === 0) return run;
  const records = await recordsOf(db, ids);

  for (const [userId, keys] of byUser) {
    const to = await recipient(db, userId, 'notifyChanges');
    if (!to) continue;
    const t = getTranslations(to.lang);
    const texts = await loadTexts(
      db,
      to.lang,
      {
        university: ids.university.filter((id) => keys.includes(key('university', id))),
        program: ids.program.filter((id) => keys.includes(key('program', id))),
        scholarship: ids.scholarship.filter((id) => keys.includes(key('scholarship', id))),
      },
      ['name'],
    );
    const blocks = keys.sort().flatMap((k) => {
      const [type, rawId] = k.split(':') as [EntityType, string];
      const record = records.get(k);
      if (!record) return [];
      const name = texts.name(type, Number(rawId), record.name).text;
      const lines = [...(changes.get(k)?.values() ?? [])].map(
        (c) => `  ${changeLine(t, to.lang, c)}`,
      );
      const unpublished = changes.get(k)?.has('unpublished');
      return [
        `• ${name}`,
        ...lines,
        ...(unpublished ? [] : [`  ${siteUrl}/${to.lang}/${PATH_OF[type]}/${record.slug}`]),
      ];
    });
    if (blocks.length === 0) continue;
    const text = [t('bot.changes.title'), '', ...blocks, '', t('bot.alerts.why')].join('\n');
    try {
      await deps.telegram(to.telegramId, text, {
        buttons: [
          [{ text: t('bot.open'), web_app: { url: appUrl(siteUrl, `/${to.lang}/my/saved`) } }],
        ],
      });
      run.sent++;
    } catch (error) {
      console.error(`[clavis bot] change digest for ${userId}: ${String(error)}`);
      run.failed++;
    }
  }
  return run;
}
