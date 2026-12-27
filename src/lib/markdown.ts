/**
 * Plain Markdown views of record pages (`/{lang}/universities/{slug}.md` and
 * the same for programs and scholarships), for AI assistants and other readers
 * that want the facts without the page around them. They hold what the page
 * holds, every tab of a university at once, in the same words: an unconfirmed
 * fact says "Not confirmed", never an estimate. Each view names its source,
 * the day it was checked and the page it belongs to.
 */
import type { Lang, MessageKey, Translate } from '../i18n';
import type { ProgramListItem, UniversityPage } from './db/catalog.ts';
import type {
  LocalText,
  PathOption,
  ProgramPage,
  ProgramSummary,
  ScholarshipPage,
  ScholarshipSummary,
} from './db/queries.ts';
import type { ProgramRequirements } from './db/schema.ts';
import { DOCUMENTS } from './db/values.ts';
import { daysBetween } from './dates.ts';
import {
  formatDate,
  formatMonth,
  formatNumber,
  formatUsd,
  languageName,
  nextIntake,
  overTuitionCap,
  TUITION_CAP_USD,
  type UsdTmtRate,
} from './format.ts';
import { hasEnglishTest, minimumLines } from './requirements.ts';
import {
  deadlineText,
  levelLabel,
  listText,
  ministryLabel,
  moneyText,
  triStateKey,
  tuitionText,
  yearsText,
} from './view.ts';

export const MARKDOWN_TYPE = 'text/markdown; charset=utf-8';

/** Characters that would change the meaning of record text inside Markdown. */
export function mdText(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_[\]<>]/g, (c) => `\\${c}`);
}

/** A link; only http(s) targets, so record data can't make a `javascript:` link. */
export function mdLink(label: string, href: string | null | undefined): string {
  if (!href) return mdText(label);
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return mdText(label);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return mdText(label);
  return `[${mdText(label)}](${url.href.replace(/[()\s]/g, encodeURIComponent)})`;
}

const text = (value: LocalText) => mdText(value.text);

export interface MarkdownContext {
  t: Translate;
  lang: Lang;
  /** e.g. https://clavis.example, for absolute links. */
  origin: string;
  today: string;
  rate: UsdTmtRate | null;
}

const recordUrl = (ctx: MarkdownContext, section: string, slug: string, ext = '') =>
  `${ctx.origin}/${ctx.lang}/${section}/${slug}${ext}`;

const item = (term: string, value: string) => `- **${mdText(term)}:** ${value}`;

/** The note, source, check date and page link every view ends its facts with. */
function provenance(
  ctx: MarkdownContext,
  record: { sourceUrl: string | null; lastChecked: string },
  pageUrl: string,
): string[] {
  const { t, lang } = ctx;
  return [
    item(
      t('common.source'),
      record.sourceUrl ? mdLink(record.sourceUrl, record.sourceUrl) : t('common.notConfirmed'),
    ),
    `- ${mdText(t('common.lastChecked', { date: formatDate(lang, record.lastChecked) }))}`,
    item(t('md.page'), mdLink(pageUrl, pageUrl)),
  ];
}

function deadline(ctx: MarkdownContext, date: string | null): string {
  return mdText(
    deadlineText(ctx.t, ctx.lang, {
      deadline: date,
      daysLeft: date === null ? null : daysBetween(ctx.today, date),
    }),
  );
}

function tuition(ctx: MarkdownContext, p: ProgramSummary): string {
  const { t, lang } = ctx;
  const money = tuitionText(t, lang, p, ctx.rate);
  if (!money) return mdText(t('common.costNotConfirmed'));
  const parts = [t('common.perYear', { amount: money.main })];
  if (money.note) parts.push(`(${money.note})`);
  if (money.overCap) {
    parts.push(`– ${t('money.overCap', { amount: formatUsd(lang, TUITION_CAP_USD) })}`);
  }
  return mdText(parts.join(' '));
}

/** One line per program in a list: name, tuition, length, language, deadline. */
function programLine(ctx: MarkdownContext, p: ProgramListItem | ProgramSummary): string {
  const { t, lang } = ctx;
  const facts = [
    tuition(ctx, p),
    mdText(yearsText(t, p.durationYears)),
    mdText(languageName(lang, p.languageOfStudy)),
    `${mdText(t('summary.deadline'))}: ${deadline(ctx, p.applicationDeadline)}`,
  ];
  if ('shortestTotalYears' in p && p.level === 'bachelor' && p.preYearRequired === 'yes') {
    facts.push(
      mdText(
        p.shortestTotalYears === null
          ? t('card.needsPreYear')
          : t('card.totalYears', { n: p.shortestTotalYears }),
      ),
    );
  }
  const link = mdLink(p.name.text, recordUrl(ctx, 'programs', p.slug, '.md'));
  return `- ${link}: ${facts.join(' · ')}`;
}

function scholarshipLine(ctx: MarkdownContext, s: ScholarshipSummary): string {
  const { t } = ctx;
  const facts = [
    mdText(t(`coverage.${s.coverage}` as MessageKey)),
    mdText(t(triStateKey('scholarship.turkmen', s.openToTurkmen))),
    `${mdText(t('summary.deadline'))}: ${mdText(deadlineText(t, ctx.lang, s))}`,
  ];
  const link = mdLink(s.name.text, recordUrl(ctx, 'scholarships', s.slug, '.md'));
  return `- ${link}: ${facts.join(' · ')}`;
}

/** Tests and documents, as the Requirements component lists them. */
export function requirementLines(
  t: Translate,
  lang: Lang,
  r: ProgramRequirements,
): { tests: string[]; documents: string[] } {
  const tests: string[] = [];
  if (!hasEnglishTest(r)) tests.push(t('requirements.noEnglishTest'));
  if (r.ieltsMin !== null) {
    tests.push(t('requirements.ielts', { score: formatNumber(lang, r.ieltsMin) }));
  }
  for (const m of minimumLines(r)) {
    tests.push(t(`requirements.${m.test}`, { score: formatNumber(lang, m.min) }));
  }
  for (const test of r.otherTests) {
    tests.push(
      test.min === null
        ? test.name
        : t('requirements.otherTest', { name: test.name, min: test.min }),
    );
  }
  // Only documents we have words for, as on the page.
  const documents = r.documents
    .filter((d) => (DOCUMENTS as readonly string[]).includes(d))
    .map((d) => t(`doc.${d}` as MessageKey));
  return { tests, documents };
}

const bullets = (lines: string[]) => lines.map((line) => `- ${mdText(line)}`);

const join = (blocks: (string | string[] | null | false)[]) =>
  `${blocks
    .filter((b): b is string | string[] => b !== null && b !== false)
    .map((b) => (Array.isArray(b) ? b.join('\n') : b))
    .filter((b) => b.length > 0)
    .join('\n\n')}\n`;

// ---------------------------------------------------------------------------
// University
// ---------------------------------------------------------------------------

export function universityMarkdown(ctx: MarkdownContext, page: UniversityPage): string {
  const { t, lang } = ctx;
  const u = page.university;
  const s = page.summary;
  const pageUrl = recordUrl(ctx, 'universities', u.slug);

  let cost = mdText(t('common.costNotConfirmed'));
  if (s.tuitionMinUsd !== null && s.tuitionMaxUsd !== null) {
    const min = moneyText(t, lang, s.tuitionMinUsd, ctx.rate);
    const max = moneyText(t, lang, s.tuitionMaxUsd, ctx.rate);
    const same = s.tuitionMinUsd === s.tuitionMaxUsd;
    const tmt = min.tmt && max.tmt ? (same ? min.tmt : `${min.tmt} – ${max.tmt}`) : null;
    cost = mdText(`${same ? min.usd : `${min.usd} – ${max.usd}`}${tmt ? ` (${tmt})` : ''}`);
    const capKey = overTuitionCap(s.tuitionMinUsd)
      ? 'money.overCap'
      : overTuitionCap(s.tuitionMaxUsd)
        ? 'money.someOverCap'
        : null;
    if (capKey) cost += ` – ${mdText(t(capKey, { amount: formatUsd(lang, TUITION_CAP_USD) }))}`;
  }

  const rankings = (
    [
      ['qs', u.rankings.qs],
      ['the', u.rankings.the],
      ['arwu', u.rankings.arwu],
      ['moscow', u.rankings.moscow],
    ] as const
  )
    .filter(([, position]) => position !== null)
    .map(([name, position]) =>
      t('card.ranking', {
        name: t(`ranking.${name}`),
        position: formatNumber(lang, position ?? 0),
      }),
    );

  const ministry =
    mdText(ministryLabel(t, u.ministryStatus)) +
    (u.ministryBasis ? ` (${mdText(t('ministry.basis', { basis: u.ministryBasis }))})` : '');

  const facts = [
    item(t('summary.ministry'), ministry),
    item(
      t('university.kind'),
      mdText(u.type ? t(`university.type.${u.type}` as MessageKey) : t('common.notConfirmed')),
    ),
    item(t('summary.cost'), cost),
    item(
      t('summary.nextDeadline'),
      s.nextDeadline === null ? mdText(t('deadline.notConfirmed')) : deadline(ctx, s.nextDeadline),
    ),
    item(
      t('summary.english'),
      mdText(
        s.ieltsMin !== null
          ? t('requirements.ieltsFrom', { score: formatNumber(lang, s.ieltsMin) })
          : s.englishListed
            ? t('summary.englishOnPrograms')
            : t('requirements.noEnglishTest'),
      ),
    ),
    item(
      t('admission.title'),
      page.competitiveness
        ? `${mdText(t(`admission.${page.competitiveness.level}`))} (${mdText(page.competitiveness.basis)})`
        : mdText(t('common.notConfirmed')),
    ),
    item(
      t('university.rankings'),
      mdText(rankings.length === 0 ? t('university.noRankings') : rankings.join('; ')),
    ),
    item(
      t('summary.openScholarships'),
      mdText(s.openScholarships === 0 ? t('summary.none') : formatNumber(lang, s.openScholarships)),
    ),
    u.website ? item(t('common.officialWebsite'), mdLink(u.website, u.website)) : null,
    ...provenance(ctx, u, pageUrl),
  ].filter((line): line is string => line !== null);

  const programs = page.bachelors.length + page.preYears.length;
  return join([
    `# ${text(u.name)}`,
    mdText(t('common.inCountry', { city: u.city, country: u.countryName.text })),
    `> ${mdText(t('md.note'))}`,
    facts,
    `## ${mdText(t('university.tab.programs'))}`,
    programs === 0 && mdText(t('university.noPrograms')),
    page.bachelors.length > 0 && `### ${mdText(t('university.group.bachelor'))}`,
    page.bachelors.map((p) => programLine(ctx, p)),
    page.preYears.length > 0 && `### ${mdText(t('university.group.preYear'))}`,
    page.preYears.map((p) => programLine(ctx, p)),
    `## ${mdText(t('university.tab.scholarships'))}`,
    page.scholarships.length === 0
      ? mdText(t('university.noScholarships'))
      : page.scholarships.map((sch) => scholarshipLine(ctx, sch)),
  ]);
}

// ---------------------------------------------------------------------------
// Program
// ---------------------------------------------------------------------------

function pathLine(ctx: MarkdownContext, path: PathOption): string {
  const { t } = ctx;
  const step = (p: ProgramSummary) =>
    `${mdLink(`${levelLabel(t, p.level)}: ${p.name.text}`, recordUrl(ctx, 'programs', p.slug, '.md'))} (${mdText(yearsText(t, p.durationYears))}, ${mdText(p.provider.name.text)})`;
  const total = mdText(t('path.total', { n: path.totalYears }));
  if (path.kind === 'direct') {
    const note = path.directEntry === 'unknown' ? ` ${mdText(t('path.directUnknown'))}` : '';
    return `- ${mdText(t('path.direct'))}, ${total}: ${step(path.bachelor)}.${note}`;
  }
  const note = mdText(t(path.entryGuaranteed ? 'path.guaranteed' : 'path.notGuaranteed'));
  return `- ${mdText(t('path.withPreYear', { level: levelLabel(t, path.preYear.level) }))}, ${total}: ${step(path.preYear)} → ${step(path.bachelor)}. ${note}`;
}

export function programMarkdown(ctx: MarkdownContext, page: ProgramPage): string {
  const { t, lang } = ctx;
  const p = page.program;
  const provider = p.provider;
  const section = provider.type === 'university' ? 'universities' : 'colleges';
  const providerUrl = recordUrl(
    ctx,
    section,
    provider.slug,
    section === 'universities' ? '.md' : '',
  );
  const intake = nextIntake(p.intakes, ctx.today);
  const shortest = page.paths[0]?.totalYears ?? null;
  const { tests, documents } = requirementLines(t, lang, p.requirements);

  const facts = [
    item(
      t('summary.ministry'),
      mdText(
        provider.ministryStatus ? ministryLabel(t, provider.ministryStatus) : t('ministry.college'),
      ),
    ),
    item(t('summary.duration'), mdText(yearsText(t, p.durationYears))),
    item(t('summary.tuition'), tuition(ctx, p)),
    item(t('summary.taughtIn'), mdText(languageName(lang, p.languageOfStudy))),
    item(
      t('summary.nextIntake'),
      mdText(intake === null ? t('common.notConfirmed') : formatMonth(lang, intake)),
    ),
    item(
      t('summary.totalPath'),
      mdText(shortest === null ? t('path.none') : t('path.total', { n: shortest })),
    ),
    item(t('summary.deadline'), deadline(ctx, p.applicationDeadline)),
    ...provenance(ctx, p, recordUrl(ctx, 'programs', p.slug)),
  ];

  return join([
    `# ${text(p.name)}`,
    `${mdText(levelLabel(t, p.level))} · ${mdLink(provider.name.text, providerUrl)} · ${mdText(
      t('common.inCountry', { city: provider.city, country: provider.countryName.text }),
    )}`,
    `> ${mdText(t('md.note'))}`,
    facts,
    `## ${mdText(t('path.options'))}`,
    page.paths.length === 0
      ? mdText(
          p.level === 'bachelor' && p.preYearRequired === 'yes'
            ? t('card.needsPreYear')
            : t('path.none'),
        )
      : page.paths.map((path) => pathLine(ctx, path)),
    `## ${mdText(t('requirements.title'))}`,
    tests.length === 0 && documents.length === 0 && mdText(t('requirements.none')),
    tests.length > 0 && `### ${mdText(t('requirements.tests'))}`,
    bullets(tests),
    documents.length > 0 && `### ${mdText(t('requirements.documents'))}`,
    bullets(documents),
    `## ${mdText(t('program.scholarships'))}`,
    page.scholarships.length === 0
      ? mdText(t('program.noScholarships'))
      : page.scholarships.map((s) => scholarshipLine(ctx, s)),
  ]);
}

// ---------------------------------------------------------------------------
// Scholarship
// ---------------------------------------------------------------------------

export function scholarshipMarkdown(ctx: MarkdownContext, page: ScholarshipPage): string {
  const { t, lang } = ctx;
  const s = page.scholarship;
  const steps =
    s.howToApply?.text
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean) ?? [];

  const facts = [
    item(
      t('summary.covers'),
      mdText(
        s.covers.length === 0
          ? t('common.notConfirmed')
          : listText(
              lang,
              s.covers.map((c) => t(`covers.${c}` as MessageKey)),
            ),
      ),
    ),
    item(t('summary.preYear'), mdText(t(triStateKey('scholarship.preYear', s.coversPreYear)))),
    item(t('summary.amount'), s.amountText ? text(s.amountText) : mdText(t('common.notConfirmed'))),
    item(t('summary.deadline'), mdText(deadlineText(t, lang, s))),
    ...provenance(ctx, s, recordUrl(ctx, 'scholarships', s.slug)),
  ];

  return join([
    `# ${text(s.name)}`,
    mdText(
      `${t('scholarship.by', { provider: s.provider })} · ${s.countryName.text} · ${t(`coverage.${s.coverage}` as MessageKey)} · ${t(triStateKey('scholarship.turkmen', s.openToTurkmen))}`,
    ),
    !s.open && mdText(t('scholarship.closed')),
    `> ${mdText(t('md.note'))}`,
    facts,
    s.eligibility.length > 0 && `## ${mdText(t('scholarship.eligibility'))}`,
    bullets(s.eligibility),
    steps.length > 0 && `## ${mdText(t('scholarship.howToApply'))}`,
    steps.map((step, i) => `${i + 1}. ${mdText(step)}`),
    `## ${mdText(t('scholarship.programs'))}`,
    page.universities.length > 0 &&
      `${mdText(t('scholarship.universities'))} ${page.universities
        .map((u) => mdLink(u.name.text, recordUrl(ctx, 'universities', u.slug, '.md')))
        .join(', ')}`,
    page.programs.length === 0 && page.universities.length === 0
      ? mdText(t('scholarship.noPrograms'))
      : page.programs.map((p) => programLine(ctx, p)),
  ]);
}

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

/**
 * A Markdown view. `Link: rel=canonical` names the HTML page, so search engines
 * count the two as one page and list the HTML one.
 */
export function markdownResponse(body: string, lang: Lang, canonical: string): Response {
  return new Response(body, {
    headers: {
      'Content-Type': MARKDOWN_TYPE,
      'Content-Language': lang,
      Link: `<${canonical}>; rel="canonical"`,
    },
  });
}

export function markdownNotFound(): Response {
  return new Response('Not found\n', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
