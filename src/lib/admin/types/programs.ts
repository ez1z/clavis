/**
 * Programs in /admin: bachelor's, foundation and language years. Tuition left
 * empty means "Cost not confirmed" (never an estimate); requirements pre-fill
 * students' tracker tasks. Tuition in its official currency sets the USD amount
 * from the rate in /admin/settings, so search and the $12,000 flag stay in USD.
 */
import { and, asc, eq, like, lt, or, type SQL } from 'drizzle-orm';
import {
  currencyRates,
  pathwayColleges,
  programs,
  savedItems,
  universities,
} from '../../db/schema.ts';
import {
  DOCUMENTS,
  FIELDS,
  PROGRAM_LEVELS,
  TRI_STATES,
  type DocumentCode,
} from '../../db/values.ts';
import { formatMonth, isCurrencyCode, tuitionToUsd } from '../../format.ts';
import { getTranslations, type MessageKey } from '../../../i18n/index.ts';
import { auditInsert, diffOf } from '../audit.ts';
import { providerOptions } from '../choices.ts';
import {
  checkPublicRecord,
  flag,
  isDate,
  isStale,
  lastCheckedOnSave,
  list,
  optionalInt,
  optionalNumber,
  slugify,
  staleBefore,
  text,
  translated,
  type FormErrors,
  type FormValues,
} from '../form.ts';
import {
  dbErrors,
  LIST_PAGE_SIZE,
  nextId,
  removeError,
  runBatch,
  type RecordType,
} from '../record-type.ts';
import { deleteTexts, readTexts, textStatements } from '../texts.ts';
import { otherTestsText, parseOtherTests, withMinimums } from '../../requirements.ts';
import {
  competitivenessColumns,
  competitivenessValues,
  readCompetitiveness,
} from '../competitiveness.ts';
import { admissionFields, admissionSection } from './universities.ts';

type Level = (typeof PROGRAM_LEVELS)[number];

/** Test and grade minimums: form name, label, range and step (whole numbers or decimals). */
const MINIMUMS = [
  ['toefl_min', 'admin.field.toeflMin', 0, 120, '1'],
  ['duolingo_min', 'admin.field.duolingoMin', 10, 160, '1'],
  ['sat_min', 'admin.field.satMin', 400, 1600, '1'],
  ['grade_min', 'admin.field.gradeMin', 2, 5, '0.1'],
] as const satisfies readonly (readonly [string, MessageKey, number, number, string])[];
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

export { otherTestsText, parseOtherTests };

export const programsAdmin: RecordType = {
  type: 'programs',
  pluralKey: 'admin.type.programs',
  singularKey: 'admin.one.programs',
  filters: ['q', 'level', 'published', 'stale'],
  searchable: true,

  async list(db, lang, f, today) {
    const t = getTranslations(lang);
    const where: SQL[] = [];
    if (f.q) {
      const q = `%${f.q}%`;
      const match = or(
        like(programs.name, q),
        like(programs.slug, q),
        like(universities.name, q),
        like(pathwayColleges.name, q),
      );
      if (match) where.push(match);
    }
    if ((PROGRAM_LEVELS as readonly string[]).includes(f.level)) {
      where.push(eq(programs.level, f.level as Level));
    }
    if (f.published) where.push(eq(programs.published, f.published === 'yes'));
    if (f.stale) where.push(lt(programs.lastChecked, staleBefore(today)));
    const rows = await db
      .select({
        id: programs.id,
        slug: programs.slug,
        name: programs.name,
        level: programs.level,
        published: programs.published,
        lastChecked: programs.lastChecked,
        university: universities.name,
        college: pathwayColleges.name,
      })
      .from(programs)
      .leftJoin(universities, eq(universities.id, programs.universityId))
      .leftJoin(pathwayColleges, eq(pathwayColleges.id, programs.collegeId))
      .where(where.length ? and(...where) : undefined)
      .orderBy(asc(programs.name), asc(programs.id))
      .limit(LIST_PAGE_SIZE + 1)
      .offset((f.page - 1) * LIST_PAGE_SIZE);
    return {
      more: rows.length > LIST_PAGE_SIZE,
      rows: rows.slice(0, LIST_PAGE_SIZE).map((p) => ({
        id: p.id,
        title: p.name,
        details: `${p.university ?? p.college ?? ''} · ${t(`level.${p.level}`)}`,
        published: p.published,
        lastChecked: p.lastChecked,
        stale: isStale(p.lastChecked, today),
        publicPath: p.published ? `/programs/${p.slug}` : null,
      })),
    };
  },

  empty(today) {
    return {
      name: { en: '', tk: '', ru: '' },
      slug: '',
      provider: '',
      level: 'bachelor',
      field: '',
      language_of_study: 'en',
      duration_years: '',
      tuition_amount: '',
      tuition_currency: '',
      tuition_per_year_usd: '',
      intakes: [],
      application_deadline: '',
      pre_year_required: 'unknown',
      ielts_min: '',
      toefl_min: '',
      duolingo_min: '',
      sat_min: '',
      grade_min: '',
      other_tests: { en: '', tk: '', ru: '' },
      documents: [],
      competitiveness: '',
      competitiveness_basis: { en: '', tk: '', ru: '' },
      competitiveness_source_url: '',
      competitiveness_last_checked: '',
      source_url: '',
      last_checked: today,
      published: false,
    };
  },

  async load(db, id) {
    const [p] = await db.select().from(programs).where(eq(programs.id, id)).limit(1);
    if (!p) return null;
    const texts = await readTexts(db, 'program', id, [
      'name',
      'other_tests',
      'competitiveness_basis',
    ]);
    const r = withMinimums(p.requirements);
    const num = (n: number | null) => (n === null ? '' : String(n));
    return {
      name: { en: p.name, ...(texts['name'] ?? { tk: '', ru: '' }) },
      slug: p.slug,
      provider: p.universityId !== null ? `university:${p.universityId}` : `college:${p.collegeId}`,
      level: p.level,
      field: p.field ?? '',
      language_of_study: p.languageOfStudy,
      duration_years: String(p.durationYears),
      tuition_amount: p.tuitionAmount === null ? '' : String(p.tuitionAmount),
      tuition_currency: p.tuitionCurrency ?? '',
      tuition_per_year_usd: p.tuitionPerYearUsd === null ? '' : String(p.tuitionPerYearUsd),
      intakes: p.intakes.map(String),
      application_deadline: p.applicationDeadline ?? '',
      pre_year_required: p.preYearRequired ?? '',
      ielts_min: num(r.ieltsMin),
      toefl_min: num(r.toeflMin),
      duolingo_min: num(r.duolingoMin),
      sat_min: num(r.satMin),
      grade_min: num(r.gradeMin5),
      other_tests: {
        en: otherTestsText(p.requirements.otherTests),
        ...(texts['other_tests'] ?? { tk: '', ru: '' }),
      },
      documents: [...p.requirements.documents],
      ...competitivenessValues(p),
      competitiveness_basis: {
        en: p.competitivenessBasis ?? '',
        ...(texts['competitiveness_basis'] ?? { tk: '', ru: '' }),
      },
      source_url: p.sourceUrl ?? '',
      last_checked: p.lastChecked,
      published: p.published,
    };
  },

  async sections(db, lang, t) {
    return [
      {
        legend: 'admin.section.basics',
        fields: [
          { kind: 'translated', name: 'name', label: 'admin.field.name', required: true },
          { kind: 'text', name: 'slug', label: 'admin.field.slug', hint: 'admin.hint.slug' },
          {
            kind: 'select',
            name: 'provider',
            label: 'admin.field.provider',
            options: await providerOptions(db, t),
            blank: 'admin.choose',
            required: true,
          },
          {
            kind: 'select',
            name: 'level',
            label: 'admin.field.level',
            options: PROGRAM_LEVELS.map((v) => ({ value: v, label: t(`level.${v}`) })),
            required: true,
          },
          {
            kind: 'select',
            name: 'field',
            label: 'admin.field.field',
            options: FIELDS.map((v) => ({ value: v, label: t(`field.${v}`) })),
            blank: 'admin.noField',
          },
          {
            kind: 'text',
            name: 'language_of_study',
            label: 'admin.field.languageOfStudy',
            hint: 'admin.hint.languageOfStudy',
            maxLength: 2,
            required: true,
          },
          {
            kind: 'number',
            name: 'duration_years',
            label: 'admin.field.durationYears',
            step: '0.5',
            min: 0.5,
            max: 8,
            required: true,
          },
          {
            kind: 'select',
            name: 'pre_year_required',
            label: 'admin.field.preYearRequired',
            hint: 'admin.hint.preYearRequired',
            options: TRI_STATES.map((v) => ({ value: v, label: t(`admin.tri.${v}`) })),
            blank: 'admin.notBachelor',
          },
        ],
      },
      {
        legend: 'admin.section.costAndDates',
        fields: [
          {
            kind: 'number',
            name: 'tuition_amount',
            label: 'admin.field.tuitionAmount',
            step: '1',
            min: 0,
          },
          {
            kind: 'text',
            name: 'tuition_currency',
            label: 'admin.field.tuitionCurrency',
            hint: 'admin.hint.tuitionCurrency',
            maxLength: 3,
            placeholder: 'MYR',
          },
          {
            kind: 'number',
            name: 'tuition_per_year_usd',
            label: 'admin.field.tuition',
            hint: 'admin.hint.tuition',
            step: '1',
            min: 0,
          },
          {
            kind: 'checkboxes',
            name: 'intakes',
            label: 'admin.field.intakes',
            options: MONTHS.map((m) => ({ value: String(m), label: formatMonth(lang, m) })),
          },
          {
            kind: 'date',
            name: 'application_deadline',
            label: 'admin.field.deadline',
            hint: 'admin.hint.deadline',
          },
        ],
      },
      {
        legend: 'admin.section.requirements',
        fields: [
          {
            kind: 'number',
            name: 'ielts_min',
            label: 'admin.field.ieltsMin',
            hint: 'admin.hint.ieltsMin',
            step: '0.5',
            min: 0,
            max: 9,
          },
          ...MINIMUMS.map(([name, label, min, max, step]) => ({
            kind: 'number' as const,
            name,
            label,
            min,
            max,
            step,
          })),
          {
            kind: 'translated',
            name: 'other_tests',
            label: 'admin.field.otherTests',
            hint: 'admin.hint.otherTests',
            multiline: true,
            rows: 3,
          },
          {
            kind: 'checkboxes',
            name: 'documents',
            label: 'admin.field.documents',
            options: DOCUMENTS.map((d) => ({ value: d, label: t(`doc.${d}`) })),
          },
        ],
      },
      admissionSection(t, 'admin.hint.programCompetitiveness'),
      {
        legend: 'admin.section.record',
        fields: [
          {
            kind: 'url',
            name: 'source_url',
            label: 'admin.field.sourceUrl',
            hint: 'admin.hint.sourceUrl',
          },
          {
            kind: 'date',
            name: 'last_checked',
            label: 'admin.field.lastChecked',
            hint: 'admin.hint.lastChecked',
          },
          { kind: 'checkbox', name: 'published', label: 'admin.field.published' },
        ],
      },
    ];
  },

  parse(form, today) {
    const name = translated(form, 'name');
    const otherTestsIn = translated(form, 'other_tests');
    const level = text(form, 'level');
    const v = {
      slug: text(form, 'slug') || slugify(name.en),
      provider: text(form, 'provider'),
      level,
      field: text(form, 'field'),
      language_of_study: text(form, 'language_of_study').toLowerCase(),
      duration_years: text(form, 'duration_years'),
      tuition_amount: text(form, 'tuition_amount'),
      tuition_currency: text(form, 'tuition_currency').toUpperCase(),
      tuition_per_year_usd: text(form, 'tuition_per_year_usd'),
      intakes: list(form, 'intakes'),
      application_deadline: text(form, 'application_deadline'),
      // Only bachelor's programs say whether a pre-year is needed.
      pre_year_required: level === 'bachelor' ? text(form, 'pre_year_required') || 'unknown' : '',
      ielts_min: text(form, 'ielts_min'),
      documents: list(form, 'documents'),
      source_url: text(form, 'source_url'),
      last_checked: lastCheckedOnSave(form, today),
      published: flag(form, 'published'),
    };
    const minimumText: Record<string, string> = Object.fromEntries(
      MINIMUMS.map(([n]) => [n, text(form, n)]),
    );
    const admissionBasis = translated(form, 'competitiveness_basis');
    const admissionText: Record<string, string> = admissionFields(form, admissionBasis);
    const values: FormValues = {
      name,
      other_tests: otherTestsIn,
      ...v,
      ...minimumText,
      ...admissionText,
      competitiveness_basis: admissionBasis,
    };
    const errors: FormErrors = {};
    checkPublicRecord(
      {
        slug: v.slug,
        name,
        sourceUrl: v.source_url,
        published: v.published,
        lastChecked: v.last_checked,
      },
      errors,
    );

    const provider = /^(university|college):(\d+)$/.exec(v.provider);
    if (!provider) errors['provider'] = { key: 'admin.error.required' };
    if (!(PROGRAM_LEVELS as readonly string[]).includes(level))
      errors['level'] = { key: 'admin.error.choice' };
    if (v.field && !(FIELDS as readonly string[]).includes(v.field))
      errors['field'] = { key: 'admin.error.choice' };
    if (!/^[a-z]{2}$/.test(v.language_of_study))
      errors['language_of_study'] = { key: 'admin.error.languageCode' };
    const duration = optionalNumber(v.duration_years, 0.5, 8);
    if (duration === null || duration === undefined)
      errors['duration_years'] = { key: 'admin.error.number' };
    const tuition = optionalInt(v.tuition_per_year_usd, 0, 1_000_000);
    if (tuition === undefined) errors['tuition_per_year_usd'] = { key: 'admin.error.number' };
    const amount = optionalInt(v.tuition_amount, 0, 1_000_000_000);
    if (amount === undefined) errors['tuition_amount'] = { key: 'admin.error.number' };
    if (v.tuition_currency && !isCurrencyCode(v.tuition_currency))
      errors['tuition_currency'] = { key: 'admin.error.currency' };
    if ((amount === null) !== (v.tuition_currency === '')) {
      errors[amount === null ? 'tuition_amount' : 'tuition_currency'] = {
        key: 'admin.error.tuitionPair',
      };
    }
    const intakes = v.intakes.map(Number);
    if (intakes.some((m) => !Number.isInteger(m) || m < 1 || m > 12))
      errors['intakes'] = { key: 'admin.error.choice' };
    if (v.application_deadline && !isDate(v.application_deadline)) {
      errors['application_deadline'] = { key: 'admin.error.date' };
    }
    if (v.pre_year_required && !(TRI_STATES as readonly string[]).includes(v.pre_year_required)) {
      errors['pre_year_required'] = { key: 'admin.error.choice' };
    }
    const ielts = optionalNumber(v.ielts_min, 0, 9);
    if (ielts === undefined) errors['ielts_min'] = { key: 'admin.error.number' };
    const minimum: Record<string, number | null> = {};
    for (const [name, , min, max, step] of MINIMUMS) {
      const raw = minimumText[name] ?? '';
      const value = step === '1' ? optionalInt(raw, min, max) : optionalNumber(raw, min, max);
      if (value === undefined) errors[name] = { key: 'admin.error.number' };
      else minimum[name] = value;
    }
    const admission = readCompetitiveness(admissionText, today);
    for (const [key, message] of Object.entries(admission.errors)) errors[key] = { key: message };
    const documents = v.documents.filter((d): d is DocumentCode =>
      (DOCUMENTS as readonly string[]).includes(d),
    );
    const otherTests = parseOtherTests(otherTestsIn.en);
    // Turkmen and Russian lines are kept in the same "name: minimum" shape.
    const otherTestsLocal = {
      tk: otherTestsText(parseOtherTests(otherTestsIn.tk)),
      ru: otherTestsText(parseOtherTests(otherTestsIn.ru)),
    };
    if (
      [otherTestsIn.en, otherTestsIn.tk, otherTestsIn.ru].some((value) =>
        parseOtherTests(value).some((t) => !t.name),
      )
    )
      errors['other_tests'] = { key: 'admin.error.otherTests' };

    return {
      values,
      errors,
      async save(db, adminId, id, before) {
        // With an official amount, USD comes from it (the same number for USD).
        let usd = tuition ?? null;
        const currency = amount !== null && amount !== undefined ? v.tuition_currency : null;
        if (currency !== null && amount !== null && amount !== undefined) {
          const [rate] =
            currency === 'USD'
              ? []
              : await db
                  .select({ perUsd: currencyRates.perUsd })
                  .from(currencyRates)
                  .where(eq(currencyRates.code, currency))
                  .limit(1);
          usd = tuitionToUsd(amount, currency, rate?.perUsd);
          if (usd === null) {
            return {
              ok: false,
              errors: { tuition_currency: { key: 'admin.error.noRate', params: { currency } } },
            };
          }
        }
        const recordId = id ?? (await nextId(db, programs));
        const isUniversity = provider?.[1] === 'university';
        const providerId = Number(provider?.[2]);
        const row = {
          slug: v.slug,
          providerType: isUniversity ? ('university' as const) : ('college' as const),
          universityId: isUniversity ? providerId : null,
          collegeId: isUniversity ? null : providerId,
          level: level as Level,
          name: name.en,
          field: (v.field || null) as (typeof FIELDS)[number] | null,
          languageOfStudy: v.language_of_study,
          durationYears: duration ?? 0,
          tuitionPerYearUsd: usd,
          tuitionAmount: currency === null ? null : (amount ?? null),
          tuitionCurrency: currency,
          intakes: [...new Set(intakes)].sort((a, b) => a - b),
          requirements: {
            ieltsMin: ielts ?? null,
            toeflMin: minimum['toefl_min'] ?? null,
            duolingoMin: minimum['duolingo_min'] ?? null,
            satMin: minimum['sat_min'] ?? null,
            gradeMin5: minimum['grade_min'] ?? null,
            otherTests,
            documents,
          },
          applicationDeadline: v.application_deadline || null,
          preYearRequired: (v.pre_year_required || null) as (typeof TRI_STATES)[number] | null,
          ...competitivenessColumns(admission.value),
          sourceUrl: v.source_url || null,
          lastChecked: v.last_checked,
          published: v.published,
        };
        try {
          await runBatch(db, [
            id === null
              ? db.insert(programs).values({ id: recordId, ...row })
              : db.update(programs).set(row).where(eq(programs.id, id)),
            ...textStatements(db, 'program', recordId, 'name', name),
            ...textStatements(db, 'program', recordId, 'other_tests', otherTestsLocal),
            ...textStatements(
              db,
              'program',
              recordId,
              'competitiveness_basis',
              admission.value ? admissionBasis : { tk: '', ru: '' },
            ),
            auditInsert(db, {
              adminId,
              action: id === null ? 'create' : 'update',
              entityType: 'program',
              entityId: recordId,
              diff: diffOf(before, values),
            }),
          ]);
          return { ok: true, id: recordId };
        } catch (error) {
          return { ok: false, errors: dbErrors(error) };
        }
      },
    };
  },

  async remove(db, adminId, id) {
    try {
      await runBatch(db, [
        db
          .delete(savedItems)
          .where(and(eq(savedItems.itemType, 'program'), eq(savedItems.itemId, id))),
        deleteTexts(db, 'program', id),
        db.delete(programs).where(eq(programs.id, id)),
        auditInsert(db, { adminId, action: 'delete', entityType: 'program', entityId: id }),
      ]);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: removeError(error) };
    }
  },

  publicPath(values, lang) {
    return values['published'] === true ? `/${lang}/programs/${String(values['slug'])}` : null;
  },
};
