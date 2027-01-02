/**
 * "Not sure what to study": school subjects and everyday activities (or saved
 * older work-kind answers) score each field on the same scale — up to 6 from
 * activities/work and 3 from subjects — so no field has a structural edge.
 * The activities and weights are our own judgment, not a validated test.
 */
import { FIELDS, type Field } from '../db/values.ts';
import {
  ACTIVITIES,
  MAX_PICKS,
  type Activity,
  type MatchAnswers,
  type Subject,
  type WorkKind,
} from './draft.ts';
import { MAX_MAJORS } from './tuning.ts';

export type Interest = Subject | WorkKind | Activity;

/** Each activity gives +2/-2 to its main field and +1/-1 to its related field (max 6 per field). */
export const ACTIVITY_FIELDS: Record<Activity, readonly [main: Field, related: Field]> = {
  sell: ['business', 'social_sciences'],
  ledger: ['business', 'computing'],
  program: ['computing', 'sciences'],
  bug: ['computing', 'engineering'],
  machine: ['engineering', 'computing'],
  device: ['engineering', 'architecture'],
  patient: ['medicine', 'education'],
  body: ['medicine', 'sciences'],
  debate: ['law', 'education'],
  unfair: ['law', 'social_sciences'],
  experiment: ['sciences', 'medicine'],
  nature: ['sciences', 'medicine'],
  survey: ['social_sciences', 'business'],
  society: ['social_sciences', 'law'],
  draw: ['arts', 'architecture'],
  film: ['arts', 'business'],
  explain: ['education', 'law'],
  children: ['education', 'arts'],
  house: ['architecture', 'engineering'],
  park: ['architecture', 'arts'],
};

const SUBJECT_POINTS: Record<Subject, Partial<Record<Field, number>>> = {
  maths: { computing: 2, engineering: 2, business: 1, sciences: 1, architecture: 1 },
  physics: { engineering: 3, sciences: 2, architecture: 1 },
  chemistry: { medicine: 2, sciences: 2, engineering: 1 },
  biology: { medicine: 3, sciences: 2 },
  computers: { computing: 3, engineering: 1 },
  languages: { education: 2, social_sciences: 1, law: 1, arts: 1 },
  literature: { arts: 2, education: 1, law: 1 },
  history: { social_sciences: 2, law: 2, education: 1 },
  art: { arts: 3, architecture: 2 },
  economics: { business: 3, social_sciences: 1 },
};

const WORK_POINTS: Record<WorkKind, Partial<Record<Field, number>>> = {
  build: { engineering: 3, architecture: 2 },
  care: { medicine: 3, education: 1, social_sciences: 1 },
  business: { business: 3 },
  create: { arts: 3, architecture: 2 },
  computing: { computing: 3 },
  rights: { law: 3, social_sciences: 1 },
  teach: { education: 3 },
  research: { sciences: 3, medicine: 1 },
};

/** Sum of a field's `n` largest values in a table, so every field normalises to the same max. */
function topSum(
  table: Record<string, Partial<Record<Field, number>>>,
  field: Field,
  n: number,
): number {
  return Object.values(table)
    .map((row) => row[field] ?? 0)
    .filter((v) => v > 0)
    .sort((a, b) => b - a)
    .slice(0, n)
    .reduce((sum, v) => sum + v, 0);
}

const SUBJECT_MAX = Object.fromEntries(
  FIELDS.map((f) => [f, topSum(SUBJECT_POINTS, f, MAX_PICKS.subjects)]),
) as Record<Field, number>;

const WORK_MAX = Object.fromEntries(
  FIELDS.map((f) => [f, topSum(WORK_POINTS, f, MAX_PICKS.work)]),
) as Record<Field, number>;

export interface SuggestedMajor {
  field: Field;
  points: number;
  /** The 1–2 answers that gave this field the most positive points, strongest first. */
  because: Interest[];
  /** True when another returned major has the same points. */
  tied: boolean;
}

/**
 * The top fields by points, among those with programs to show. Ties at the
 * cutoff are included up to MAX_MAJORS so list order does not split equal fits.
 */
export function suggestMajors(
  answers: Pick<MatchAnswers, 'subjects' | 'work' | 'activities'>,
  available: ReadonlySet<Field>,
  count = 3,
): SuggestedMajor[] {
  if (count <= 0) return [];
  const hasActivities = ACTIVITIES.some((id) => answers.activities?.[id] !== undefined);
  const useWork = !hasActivities && answers.work.length > 0;

  const sorted = FIELDS.filter((field) => available.has(field))
    .map((field) => {
      const givers: { answer: Interest; points: number; order: number }[] = [];
      let order = 0;

      const subMax = SUBJECT_MAX[field];
      let subjectRaw = 0;
      for (const subject of answers.subjects) {
        const raw = SUBJECT_POINTS[subject][field] ?? 0;
        if (raw > 0) {
          subjectRaw += raw;
          givers.push({ answer: subject, points: (3 * raw) / subMax, order });
        }
        order += 1;
      }
      let total = subMax > 0 ? (3 * subjectRaw) / subMax : 0;

      if (!useWork) {
        for (const id of ACTIVITIES) {
          const reply = answers.activities?.[id];
          if (reply === 'yes' || reply === 'no') {
            const [main, related] = ACTIVITY_FIELDS[id];
            const weight = field === main ? 2 : field === related ? 1 : 0;
            if (weight > 0) {
              if (reply === 'yes') {
                total += weight;
                givers.push({ answer: id, points: weight, order });
              } else {
                total -= weight;
              }
            }
          }
          order += 1;
        }
      } else {
        const workMax = WORK_MAX[field];
        let workRaw = 0;
        for (const kind of answers.work) {
          const raw = WORK_POINTS[kind][field] ?? 0;
          if (raw > 0) {
            workRaw += raw;
            givers.push({ answer: kind, points: (6 * raw) / workMax, order });
          }
          order += 1;
        }
        if (workMax > 0) total += (6 * workRaw) / workMax;
      }

      givers.sort(
        (a, b) => Math.round(b.points * 100) - Math.round(a.points * 100) || a.order - b.order,
      );
      return {
        field,
        points: Math.round(total * 100) / 100,
        because: givers.slice(0, 2).map((g) => g.answer),
      };
    })
    .filter((m) => m.points > 0)
    .sort((a, b) => b.points - a.points || FIELDS.indexOf(a.field) - FIELDS.indexOf(b.field));

  if (sorted.length === 0) return [];
  const limit = Math.max(count, MAX_MAJORS);
  const cutoffItem = sorted[count - 1];
  const nextItem = sorted[count];
  let picked: typeof sorted;
  if (!cutoffItem || !nextItem || nextItem.points !== cutoffItem.points) {
    picked = sorted.slice(0, count);
  } else {
    const cutoff = cutoffItem.points;
    const end = sorted.findIndex((m, i) => i >= count && m.points !== cutoff);
    const groupEnd = end === -1 ? sorted.length : end;
    if (groupEnd <= limit) {
      picked = sorted.slice(0, groupEnd);
    } else {
      // Cutting the oversized tied group leaves only strictly stronger fits, if any.
      const above = sorted.filter((m) => m.points > cutoff);
      picked = above.length > 0 ? above : sorted.slice(0, limit);
    }
  }

  const counts = new Map<number, number>();
  for (const m of picked) counts.set(m.points, (counts.get(m.points) ?? 0) + 1);
  return picked.map((m) => ({ ...m, tied: (counts.get(m.points) ?? 0) > 1 }));
}
