/**
 * "Not sure what to study" (design 5.5): school subjects a student enjoys and
 * the kind of work they'd like give points to fields of study. The top fields
 * become "Majors for you". The table is content: a first version for Eziz
 * to review.
 */
import { FIELDS, type Field } from '../db/values.ts';
import type { Subject, WorkKind } from './draft.ts';

export type Interest = Subject | WorkKind;

export const INTEREST_POINTS: Record<Interest, Partial<Record<Field, number>>> = {
  // School subjects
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
  // Kinds of work
  build: { engineering: 3, architecture: 2 },
  care: { medicine: 3, education: 1, social_sciences: 1 },
  business: { business: 3 },
  create: { arts: 3, architecture: 2 },
  computing: { computing: 3 },
  rights: { law: 3, social_sciences: 1 },
  teach: { education: 3 },
  research: { sciences: 3, medicine: 1 },
};

export interface SuggestedMajor {
  field: Field;
  points: number;
  /** The 1–2 answers that gave this field the most points, strongest first. */
  because: Interest[];
}

/**
 * The top fields by points, among those with programs to show. Ties follow
 * FIELDS order; a field nobody's answers point to is never suggested.
 */
export function suggestMajors(
  subjects: readonly Subject[],
  work: readonly WorkKind[],
  available: ReadonlySet<Field>,
  count = 3,
): SuggestedMajor[] {
  const answers: Interest[] = [...subjects, ...work];
  return FIELDS.filter((field) => available.has(field))
    .map((field) => {
      const givers = answers
        .map((answer, order) => ({ answer, order, points: INTEREST_POINTS[answer][field] ?? 0 }))
        .filter((g) => g.points > 0)
        // Strongest first; equal points keep the answers' order (subjects, then work).
        .sort((a, b) => b.points - a.points || a.order - b.order);
      return {
        field,
        points: givers.reduce((sum, g) => sum + g.points, 0),
        because: givers.slice(0, 2).map((g) => g.answer),
      };
    })
    .filter((m) => m.points > 0)
    .sort((a, b) => b.points - a.points || FIELDS.indexOf(a.field) - FIELDS.indexOf(b.field))
    .slice(0, count);
}
