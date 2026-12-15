/**
 * What each Find my match step shows (design 5.3): its section, question,
 * options with their icons, and how many may be picked. The pages render
 * from this; answers.ts reads what comes back.
 */
import type { MessageKey } from '../../i18n/index.ts';
import { FIELDS } from '../db/values.ts';
import {
  MAX_PICKS,
  PLACES,
  PRE_YEAR,
  PRIORITIES,
  SCHOLARSHIP,
  STARTS,
  STUDY_LANGS,
  SUBJECTS,
  WORK_KINDS,
  type Draft,
  type StepSlug,
} from './draft.ts';
import { BUDGET_STEPS } from './tuning.ts';

export type IconName =
  | 'book'
  | 'bulb'
  | 'laptop'
  | 'compass'
  | 'briefcase'
  | 'scales'
  | 'heart-hand'
  | 'flask'
  | 'palette'
  | 'building'
  | 'city'
  | 'tree'
  | 'globe'
  | 'wallet'
  | 'star'
  | 'shield'
  | 'people'
  | 'lock'
  | 'arrow'
  | 'scholarships'
  | 'calendar';

export interface QuestionOption {
  value: string;
  label: MessageKey;
  hint?: MessageKey;
  icon?: IconName;
}

export type Question =
  | {
      kind: 'radio' | 'checkbox';
      /** Form field name (a MatchAnswers key, or `budget`). */
      name: string;
      /** Cards with icon and hint, or compact chips. */
      look: 'cards' | 'chips';
      options: QuestionOption[];
      /** Checkboxes: most that may be picked. */
      max?: number;
    }
  | { kind: 'countries'; name: 'countries' }
  | { kind: 'scores' };

export type Section = 'timing' | 'study' | 'where' | 'scores' | 'path' | 'money' | 'priorities';

export const SECTION: Record<StepSlug, Section> = {
  start: 'timing',
  know: 'study',
  majors: 'study',
  subjects: 'study',
  work: 'study',
  countries: 'where',
  place: 'where',
  language: 'where',
  scores: 'scores',
  preyear: 'path',
  budget: 'money',
  scholarship: 'money',
  priorities: 'priorities',
};

/** Steps that may be skipped. */
export const OPTIONAL_STEPS: readonly StepSlug[] = ['scores'];

const FIELD_ICONS: Record<(typeof FIELDS)[number], IconName> = {
  business: 'briefcase',
  computing: 'laptop',
  engineering: 'compass',
  medicine: 'heart-hand',
  law: 'scales',
  sciences: 'flask',
  social_sciences: 'people',
  arts: 'palette',
  education: 'book',
  architecture: 'building',
};
const WORK_ICONS: Record<(typeof WORK_KINDS)[number], IconName> = {
  build: 'compass',
  care: 'heart-hand',
  business: 'briefcase',
  create: 'palette',
  computing: 'laptop',
  rights: 'scales',
  teach: 'book',
  research: 'flask',
};
const PLACE_ICONS: Record<(typeof PLACES)[number], IconName> = {
  big: 'city',
  small: 'tree',
  any: 'globe',
};
const PRIORITY_ICONS: Record<(typeof PRIORITIES)[number], IconName> = {
  cost: 'wallet',
  ministry: 'shield',
  ranking: 'star',
  short: 'arrow',
  scholarship: 'scholarships',
  safety: 'lock',
  turkmen: 'people',
};

const keyOf = (key: string) => key as MessageKey;

export function questionFor(step: StepSlug): Question {
  switch (step) {
    case 'start':
      return {
        kind: 'radio',
        name: 'start',
        look: 'cards',
        options: STARTS.map((value) => ({
          value,
          label: keyOf(`match.opt.start.${value}`),
          icon: 'calendar',
        })),
      };
    case 'know':
      return {
        kind: 'radio',
        name: 'knowsMajor',
        look: 'cards',
        options: [
          {
            value: 'yes',
            label: 'match.opt.know.yes',
            hint: 'match.opt.know.yesHint',
            icon: 'book',
          },
          { value: 'no', label: 'match.opt.know.no', hint: 'match.opt.know.noHint', icon: 'bulb' },
        ],
      };
    case 'majors':
      return {
        kind: 'checkbox',
        name: 'fields',
        look: 'cards',
        max: MAX_PICKS.fields,
        options: FIELDS.map((value) => ({
          value,
          label: keyOf(`field.${value}`),
          icon: FIELD_ICONS[value],
        })),
      };
    case 'subjects':
      return {
        kind: 'checkbox',
        name: 'subjects',
        look: 'chips',
        max: MAX_PICKS.subjects,
        options: SUBJECTS.map((value) => ({ value, label: keyOf(`match.subject.${value}`) })),
      };
    case 'work':
      return {
        kind: 'checkbox',
        name: 'work',
        look: 'cards',
        max: MAX_PICKS.work,
        options: WORK_KINDS.map((value) => ({
          value,
          label: keyOf(`match.work.${value}`),
          icon: WORK_ICONS[value],
        })),
      };
    case 'countries':
      return { kind: 'countries', name: 'countries' };
    case 'place':
      return {
        kind: 'radio',
        name: 'place',
        look: 'cards',
        options: PLACES.map((value) => ({
          value,
          label: keyOf(`match.opt.place.${value}`),
          icon: PLACE_ICONS[value],
        })),
      };
    case 'language':
      return {
        kind: 'checkbox',
        name: 'languages',
        look: 'cards',
        options: STUDY_LANGS.map((value) => ({
          value,
          label: keyOf(`match.opt.language.${value}`),
          ...(value === 'other_after_year' ? { hint: keyOf('match.opt.language.otherHint') } : {}),
        })),
      };
    case 'scores':
      return { kind: 'scores' };
    case 'preyear':
      return {
        kind: 'radio',
        name: 'preYear',
        look: 'cards',
        options: PRE_YEAR.map((value) => ({
          value,
          label: keyOf(`match.opt.preyear.${value}`),
          hint: keyOf(`match.opt.preyear.${value}Hint`),
        })),
      };
    case 'budget':
      return {
        kind: 'radio',
        name: 'budget',
        look: 'cards',
        options: [
          ...BUDGET_STEPS.map((value) => ({
            value: String(value),
            label: keyOf('match.opt.budget.upTo'),
            icon: 'wallet' as const,
          })),
          { value: 'more', label: 'match.opt.budget.more', icon: 'wallet' },
          { value: 'unsure', label: 'match.opt.budget.unsure' },
        ],
      };
    case 'scholarship':
      return {
        kind: 'radio',
        name: 'scholarship',
        look: 'cards',
        options: SCHOLARSHIP.map((value) => ({
          value,
          label: keyOf(`match.opt.scholarship.${value}`),
        })),
      };
    case 'priorities':
      return {
        kind: 'checkbox',
        name: 'priorities',
        look: 'cards',
        max: MAX_PICKS.priorities,
        options: PRIORITIES.map((value) => ({
          value,
          label: keyOf(`match.opt.priority.${value}`),
          icon: PRIORITY_ICONS[value],
        })),
      };
  }
}

/** The values a step's form shows as picked, from the draft. */
export function pickedValues(step: StepSlug, d: Draft): string[] {
  switch (step) {
    case 'start':
      return d.start ? [d.start] : [];
    case 'know':
      return d.knowsMajor === undefined ? [] : [d.knowsMajor ? 'yes' : 'no'];
    case 'majors':
      return d.fields ?? [];
    case 'subjects':
      return d.subjects ?? [];
    case 'work':
      return d.work ?? [];
    case 'countries':
      return d.countries === 'any' ? ['any'] : (d.countries ?? []);
    case 'place':
      return d.place ? [d.place] : [];
    case 'language':
      return d.languages ?? [];
    case 'preyear':
      return d.preYear ? [d.preYear] : [];
    case 'budget':
      if (d.budgetUsd === undefined) return [];
      return [d.budgetUsd === null ? 'unsure' : String(d.budgetUsd)];
    case 'scholarship':
      return d.scholarship ? [d.scholarship] : [];
    case 'priorities':
      return d.priorities ?? [];
    case 'scores':
      return [];
  }
}

/** The question for this role: parents read "your child". */
export function questionKey(step: StepSlug, role: Draft['role']): MessageKey {
  return keyOf(`match.q.${step}.${role}`);
}
