/**
 * Inline search: `@myclavisbot inha` in any chat lists universities and
 * programs, and the picked one is posted as a short card with an
 * Open in Clavis button. Built for family group chats, where the decision is
 * often made.
 *
 * Facts only, from our data: Ministry status, tuition (or "Cost not
 * confirmed"), deadline (or "Deadline not confirmed"), Last checked. The same
 * full-text index as the SearchBox, so a Turkmen, Russian or English word
 * finds the record.
 */
import { PARAM, parseProgramFilters, parseUniversityFilters } from '../search/filters.ts';
import {
  searchPrograms,
  searchUniversities,
  type ProgramCard,
  type UniversityCard,
} from '../db/queries.ts';
import { formatDate, formatMoney, formatUsd } from '../format.ts';
import type { Translate } from '../../i18n/index.ts';
import type { Lang } from '../../i18n/config.ts';
import { appUrl, whoIs, type BotDeps } from './context.ts';
import { miniAppLink } from './start-param.ts';
import type { InlineQuery } from './updates.ts';

/** Words shorter than this find too much; the empty answer offers Open Clavis instead. */
export const MIN_QUERY = 2;
export const UNIVERSITIES_SHOWN = 6;
export const PROGRAMS_SHOWN = 8;
/** Seconds Telegram may keep an answer: the catalogue changes rarely. */
export const INLINE_CACHE_SECONDS = 300;

interface Article {
  type: 'article';
  id: string;
  title: string;
  description: string;
  input_message_content: { message_text: string; link_preview_options: { is_disabled: true } };
  reply_markup: { inline_keyboard: { text: string; url: string }[][] };
}

function tuitionText(t: Translate, lang: Lang, p: ProgramCard): string {
  if (p.tuitionAmount !== null && p.tuitionCurrency) {
    return t('common.perYear', { amount: formatMoney(lang, p.tuitionAmount, p.tuitionCurrency) });
  }
  if (p.tuitionPerYearUsd !== null)
    return t('common.perYear', { amount: formatUsd(lang, p.tuitionPerYearUsd) });
  return t('common.costNotConfirmed');
}

function article(
  id: string,
  title: string,
  description: string,
  lines: string[],
  button: { text: string; url: string },
): Article {
  return {
    type: 'article',
    id,
    title,
    description,
    input_message_content: {
      message_text: lines.join('\n'),
      link_preview_options: { is_disabled: true },
    },
    reply_markup: { inline_keyboard: [[button]] },
  };
}

export function universityArticle(
  deps: Pick<BotDeps, 'siteUrl' | 'botUsername'>,
  t: Translate,
  lang: Lang,
  u: UniversityCard,
): Article {
  const place = t('common.inCountry', { city: u.city, country: u.countryName.text });
  const ministry = t(`ministry.${u.ministryStatus}`);
  const url = `${deps.siteUrl}/${lang}/universities/${u.slug}`;
  return article(
    `u-${u.id}`,
    u.name.text,
    `${place} · ${ministry}`,
    [
      u.name.text,
      place,
      ministry,
      t('common.lastChecked', { date: formatDate(lang, u.lastChecked) }),
      url,
    ],
    {
      text: t('bot.inline.open'),
      url: deps.botUsername ? miniAppLink(deps.botUsername, { kind: 'university', id: u.id }) : url,
    },
  );
}

export function programArticle(
  deps: Pick<BotDeps, 'siteUrl' | 'botUsername'>,
  t: Translate,
  lang: Lang,
  p: ProgramCard,
): Article {
  const provider = p.provider.name.text;
  const place = t('common.inCountry', {
    city: p.provider.city,
    country: p.provider.countryName.text,
  });
  const tuition = tuitionText(t, lang, p);
  const deadline = p.applicationDeadline
    ? `${t('bot.changes.deadline', { date: formatDate(lang, p.applicationDeadline) })}`
    : t('deadline.notConfirmed');
  const url = `${deps.siteUrl}/${lang}/programs/${p.slug}`;
  const ministry = p.provider.ministryStatus ? t(`ministry.${p.provider.ministryStatus}`) : null;
  return article(
    `p-${p.id}`,
    `${p.name.text} · ${t(`level.${p.level}`)}`,
    `${provider} · ${tuition}`,
    [
      `${p.name.text} · ${t(`level.${p.level}`)}`,
      `${provider}, ${place}`,
      ...(ministry ? [ministry] : []),
      tuition,
      deadline,
      t('common.lastChecked', { date: formatDate(lang, p.lastChecked) }),
      url,
    ],
    {
      text: t('bot.inline.open'),
      url: deps.botUsername ? miniAppLink(deps.botUsername, { kind: 'program', id: p.id }) : url,
    },
  );
}

export async function inlineResults(
  deps: BotDeps,
  lang: Lang,
  t: Translate,
  query: string,
): Promise<Article[]> {
  const q = query.trim();
  if (q.length < MIN_QUERY) return [];
  const params = new URLSearchParams({ [PARAM.q]: q });
  const [unis, progs] = await Promise.all([
    searchUniversities(deps.db, parseUniversityFilters(params), {
      lang,
      today: deps.today,
      pageSize: UNIVERSITIES_SHOWN,
    }),
    searchPrograms(deps.db, parseProgramFilters(params), {
      lang,
      today: deps.today,
      pageSize: PROGRAMS_SHOWN,
    }),
  ]);
  return [
    ...unis.items.map((u) => universityArticle(deps, t, lang, u)),
    ...progs.items.map((p) => programArticle(deps, t, lang, p)),
  ];
}

export async function answerInline(deps: BotDeps, query: InlineQuery): Promise<void> {
  const who = await whoIs(deps, query.from);
  const results = await inlineResults(deps, who.lang, who.t, query.query);
  const hint =
    query.query.trim().length < MIN_QUERY ? who.t('bot.inline.hint') : who.t('bot.inline.nothing');
  await deps.api('answerInlineQuery', {
    inline_query_id: query.id,
    results,
    cache_time: INLINE_CACHE_SECONDS,
    // Results depend on the asker's language.
    is_personal: true,
    // Above the results: opens the Mini App (the bot's chat must allow it; Telegram handles that).
    ...(results.length === 0
      ? { button: { text: hint, web_app: { url: appUrl(deps.siteUrl, `/${who.lang}/search`) } } }
      : {}),
  });
}
