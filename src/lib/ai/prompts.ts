/**
 * The fixed system prompts (one per kind) and the reply schema Gemini must
 * follow. Changing any wording means bumping PROMPT_VERSION, so saved answers
 * written under the old prompt are not reused.
 */
import type { Lang } from '../../i18n/config.ts';
import { ITEM_MAX, NEXT_MAX, POINTS_MAX, SUMMARY_MAX, WARNINGS_MAX } from './answer.ts';

export const PROMPT_VERSION = '2';

export const AI_KINDS = ['match_review', 'record_fit', 'record_summary', 'tracker_next'] as const;
export type AiKind = (typeof AI_KINDS)[number];

/** Kinds built from a student's own answers or tracker; their saved copies expire sooner. */
export const PERSONAL_KINDS: readonly AiKind[] = ['match_review', 'record_fit', 'tracker_next'];

const LANGUAGE_NAME: Record<Lang, string> = {
  tk: 'Turkmen (Latin script)',
  ru: 'Russian',
  en: 'English',
};

const STYLE: Record<Lang, string> = {
  tk: 'Turkmen style: plain, polite words; address the reader as "siz"; short sentences; Latin script only, with the letters ç ä ž ň ö ş ü ý; no Russian or English words where a Turkmen word exists.',
  ru: 'Russian style: plain and polite; address the reader as "вы"; short sentences; no slang and no bureaucratic phrases.',
  en: 'English style: plain and polite; short sentences; no jargon.',
};

const RULES = `You write a short review for a student from Turkmenistan, or their parent, from facts that Clavis has checked. Rules, all of them strict:
1. Use only the facts in the user message. Never add a fact, a number, a name, a date, a rule or a comparison that is not in the facts.
2. A fact that is null or missing is unknown. Say it is "not confirmed" (in the output language); never estimate, round up or guess it.
3. Every number you write must appear in the facts. Do not calculate new numbers. Write dates as they are in the facts.
4. Never promise or predict admission or a scholarship. "chance" values come from Clavis's own scoring: explain them, do not change them.
5. Never recommend agents, agencies, consultants or any outside website or service. Point only to Clavis's own pages and to the Source and Last checked shown on each record.
6. Say nothing about how study years are reported to any authority. State total years of study only as the fact given.
7. Plain text only: no markdown, no lists inside a string, no HTML, no links, no emojis.
8. Be short: "summary" at most ${SUMMARY_MAX} characters; at most ${POINTS_MAX} "points", ${WARNINGS_MAX} "warnings" and ${NEXT_MAX} "next" items, each at most ${ITEM_MAX} characters. Leave a list empty when there is nothing true to say.
9. What goes where. "points": good or neutral facts that help the reader, such as a Ministry approval, open scholarships, a cost within budget or a met requirement. "warnings": only what could stop, delay or cost the student, such as a fact that is not confirmed, a requirement not met, a deadline that is close, passed or missing, a cost over budget, or a Ministry status other than approved. Good news never goes in "warnings" and a risk never goes in "points". A fact that is neither goes nowhere.
Reply only with the JSON object described by the response schema.`;

const TASKS: Record<AiKind, string> = {
  match_review: `Task: review the student's top matches. "answers" are what the student told Clavis; "top" are the best-ranked programs in order. In "summary" say in two or three sentences how well the matches fit the answers. In "points" say why the first matches fit (use each program's "reasons"). In "warnings" say what to watch (use "warnings", unknown cost, unknown chance, pre-year). In "next" give up to three concrete next steps, such as checking a deadline or a requirement shown in the facts.`,
  record_fit: `Task: explain whether this program, or the programs of this university, fit the student. "answers" are what the student told Clavis. "fit" lists the programs that passed Clavis's checks, with "chance", "reasons" and "warnings"; "not_matching" counts programs that did not pass, by reason (budget, requirement, pre_year, funding, deadline, competitive). If "fit" is empty, say honestly that nothing matches and which reasons are named. Do not rank or change anything yourself.`,
  record_summary: `Task: summarize this record in plain words for someone who has not seen it. In "summary" say who it suits and what it is. In "points" give cost per year, total years of the path, language of study and the main requirements, using only given facts. Put a Ministry approval and open scholarships in "points" when the facts show them. In "warnings" say only what is not confirmed or could be a problem (an unknown cost or deadline, a Ministry status that is not approved, a hard requirement). In "next" give up to three steps, such as comparing with another program on Clavis or checking the Source.`,
  tracker_next: `Task: tell the student what to do next on one tracked item. "days_left" and "today" are computed by Clavis; use them as given. In "summary" say where they are (stage, deadline). In "points" say which open tasks matter most, in order. In "warnings" mention a close or passed deadline or a missing deadline. In "next" give up to three concrete next actions from the open tasks. Done tasks are for context only.`,
};

/** The system instruction for one kind, in the language the reader chose. */
export function systemPrompt(kind: AiKind, lang: Lang): string {
  return [
    RULES,
    TASKS[kind],
    `Write the whole reply in ${LANGUAGE_NAME[lang]}. ${STYLE[lang]}`,
    'Names of universities and programs may stay as given in the facts.',
  ].join('\n\n');
}

/** The reply shape in Gemini's schema format (an OpenAPI subset). */
export const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING' },
    points: {
      type: 'ARRAY',
      description: 'Good or neutral facts that help the reader. Never a risk.',
      items: { type: 'STRING' },
      maxItems: POINTS_MAX,
    },
    warnings: {
      type: 'ARRAY',
      description:
        'Only risks: unknowns, unmet requirements, deadlines, costs over budget. Never good news.',
      items: { type: 'STRING' },
      maxItems: WARNINGS_MAX,
    },
    next: {
      type: 'ARRAY',
      description: 'Concrete next steps on Clavis.',
      items: { type: 'STRING' },
      maxItems: NEXT_MAX,
    },
  },
  required: ['summary', 'points', 'warnings', 'next'],
  propertyOrdering: ['summary', 'points', 'warnings', 'next'],
} as const;
