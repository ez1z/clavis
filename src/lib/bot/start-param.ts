/**
 * Deep links into Clavis from Telegram.
 *
 * - `t.me/<bot>?startapp=<param>` opens the Mini App; Telegram signs the param
 *   into `initData` as `start_param`, and `/tg` sends the student to its page.
 * - `t.me/<bot>?start=<param>` opens the chat; `/start <param>` answers with a
 *   button to the same page.
 *
 * Telegram allows 1–64 characters of `[A-Za-z0-9_-]`, so params carry record
 * ids, not slugs (some slugs are longer): `u-12` university, `p-34` program,
 * `s-5` scholarship, `t-88` discussion thread, `tr-7` tracker item, or one of
 * the plain pages below. The id is looked up when the link is opened, so a
 * renamed record's link keeps working.
 */
import { and, eq } from 'drizzle-orm';
import type { Lang } from '../../i18n/config.ts';
import type { Db } from '../db/client.ts';
import { programs, scholarships, threads, universities } from '../db/schema.ts';
import { threadPath } from '../discussions-view.ts';

export const PAGES = {
  tracker: 'my/tracker',
  saved: 'my/saved',
  profile: 'my/profile',
  match: 'match',
  search: 'search',
  scholarships: 'scholarships',
  discussions: 'discussions',
} as const;
export type PageParam = keyof typeof PAGES;

export type StartTarget =
  | { kind: 'university' | 'program' | 'scholarship' | 'thread' | 'tracker-item'; id: number }
  | { kind: 'page'; page: PageParam };

const PREFIX = {
  university: 'u',
  program: 'p',
  scholarship: 's',
  thread: 't',
  'tracker-item': 'tr',
} as const;
const KIND_OF = Object.fromEntries(Object.entries(PREFIX).map(([k, v]) => [v, k])) as Record<
  string,
  Exclude<StartTarget['kind'], 'page'>
>;

const PARAM_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_ID = 2_147_483_647;

export function encodeStartParam(target: StartTarget): string {
  return target.kind === 'page' ? target.page : `${PREFIX[target.kind]}-${target.id}`;
}

/** Null for anything that isn't one of ours (a param typed by hand, an old format). */
export function decodeStartParam(param: string | null | undefined): StartTarget | null {
  if (!param || !PARAM_RE.test(param)) return null;
  if (Object.hasOwn(PAGES, param)) return { kind: 'page', page: param as PageParam };
  const match = /^([a-z]{1,2})-([1-9][0-9]{0,9})$/.exec(param);
  if (!match) return null;
  const kind = KIND_OF[match[1] ?? ''];
  const id = Number(match[2]);
  if (!kind || id > MAX_ID) return null;
  return { kind, id };
}

/**
 * The page a param leads to, as a same-site path in `lang`; null when the
 * record is gone or unpublished. Tracker items are only checked for shape:
 * the tracker page itself shows nothing that isn't the viewer's.
 */
export async function startPath(db: Db, lang: Lang, target: StartTarget): Promise<string | null> {
  switch (target.kind) {
    case 'page':
      return `/${lang}/${PAGES[target.page]}`;
    case 'tracker-item':
      return `/${lang}/my/tracker/${target.id}`;
    case 'university': {
      const row = await db
        .select({ slug: universities.slug })
        .from(universities)
        .where(and(eq(universities.id, target.id), eq(universities.published, true)))
        .get();
      return row ? `/${lang}/universities/${row.slug}` : null;
    }
    case 'program': {
      const row = await db
        .select({ slug: programs.slug })
        .from(programs)
        .where(and(eq(programs.id, target.id), eq(programs.published, true)))
        .get();
      return row ? `/${lang}/programs/${row.slug}` : null;
    }
    case 'scholarship': {
      const row = await db
        .select({ slug: scholarships.slug })
        .from(scholarships)
        .where(and(eq(scholarships.id, target.id), eq(scholarships.published, true)))
        .get();
      return row ? `/${lang}/scholarships/${row.slug}` : null;
    }
    case 'thread': {
      const row = await db
        .select({ topic: threads.topicSlug })
        .from(threads)
        .where(and(eq(threads.id, target.id), eq(threads.status, 'open')))
        .get();
      return row ? threadPath(lang, row.topic, target.id) : null;
    }
  }
}

/** `https://t.me/<bot>?startapp=<param>`: opens the Mini App on that page, from any chat. */
export function miniAppLink(botUsername: string, target: StartTarget): string {
  return `https://t.me/${botUsername}?startapp=${encodeStartParam(target)}`;
}
