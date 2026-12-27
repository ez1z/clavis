import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { getTranslations } from '../../src/i18n';
import { getUniversityPage } from '../../src/lib/db/catalog';
import { getProgramWithPathways, getScholarshipWithPrograms } from '../../src/lib/db/queries';
import {
  mdLink,
  mdText,
  programMarkdown,
  requirementLines,
  scholarshipMarkdown,
  universityMarkdown,
  type MarkdownContext,
} from '../../src/lib/markdown';
import { createTestDb, TODAY, type TestDb } from './db/test-db';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
}, 60_000);
afterAll(() => t.dispose());

const ctx: MarkdownContext = {
  t: getTranslations('en'),
  lang: 'en',
  origin: 'https://clavis.example',
  today: TODAY,
  rate: null,
};
const opts = { lang: 'en' as const, today: TODAY };

describe('Markdown helpers', () => {
  test('record text cannot add links, emphasis or HTML', () => {
    expect(mdText('[x](javascript:alert(1)) <b>*a*</b>')).toBe(
      '\\[x\\](javascript:alert(1)) \\<b\\>\\*a\\*\\</b\\>',
    );
    expect(mdText('two\nlines')).toBe('two lines');
  });

  test('links are http(s) only', () => {
    expect(mdLink('Site', 'https://uni.example/a b')).toBe('[Site](https://uni.example/a%20b)');
    expect(mdLink('Bad', 'javascript:alert(1)')).toBe('Bad');
    expect(mdLink('None', null)).toBe('None');
  });

  test('requirements say when no English test is listed', () => {
    // A document code with no words yet (bad data) is left out, as on the page.
    const unknownDocument = 'no-such-document' as 'passport';
    const lines = requirementLines(ctx.t, 'en', {
      ieltsMin: null,
      toeflMin: null,
      duolingoMin: null,
      satMin: null,
      gradeMin5: null,
      otherTests: [],
      documents: ['passport', unknownDocument],
    });
    expect(lines.tests).toEqual(['No English test listed']);
    expect(lines.documents).toEqual(['Passport']);
  });
});

describe('record views', () => {
  test('a university view has its facts, source, check date and every list', async () => {
    const page = await getUniversityPage(t.db, 'demo-university-1', opts);
    if (!page) throw new Error('demo university missing');
    const md = universityMarkdown(ctx, page);
    expect(md).toMatch(/^# Demo University 1\n/);
    expect(md).toContain('**Ministry status:** Ministry-approved');
    expect(md).toContain('**Source:** [');
    expect(md).toContain('Last checked');
    expect(md).toContain('[https://clavis.example/en/universities/demo-university-1]');
    expect(md).toContain('## Programs');
    expect(md).toContain('## Scholarships');
    expect(md).toContain('(https://clavis.example/en/programs/');
    expect(md).not.toContain('undefined');
    expect(md).not.toContain('null');
  });

  test('a program with no confirmed cost says so', async () => {
    const page = await getProgramWithPathways(t.db, 'demo-u1-medicine', opts);
    if (!page) throw new Error('demo program missing');
    const md = programMarkdown(ctx, page);
    expect(md).toContain('**Tuition:** Cost not confirmed');
    expect(md).toContain('## Ways to a bachelor');
    expect(md).toContain('## Requirements');
    expect(md).not.toContain('undefined');
  });

  test('a scholarship view lists who can apply and where it can be used', async () => {
    const page = await getScholarshipWithPrograms(t.db, 'demo-scholarship-1', opts);
    if (!page) throw new Error('demo scholarship missing');
    const md = scholarshipMarkdown(ctx, page);
    expect(md).toMatch(/^# Demo Scholarship 1\n/);
    expect(md).toContain('## Can you apply?');
    expect(md).toContain('## Programs you can use it at');
    expect(md).not.toContain('undefined');
  });
});
