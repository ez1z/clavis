import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { llmsTxt, loadLlmsData } from '../../src/lib/llms';
import { createTestDb, type TestDb } from './db/test-db';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
}, 60_000);
afterAll(() => t.dispose());

describe('llms.txt', () => {
  test('lists every published university and scholarship with its Markdown view', async () => {
    const data = await loadLlmsData(t.d1);
    const count = async (sql: string) => (await t.d1.prepare(sql).first<{ n: number }>())?.n ?? 0;
    expect(data.universities).toHaveLength(
      await count('SELECT count(*) AS n FROM universities WHERE published = 1'),
    );
    expect(data.scholarships).toHaveLength(
      await count('SELECT count(*) AS n FROM scholarships WHERE published = 1'),
    );

    const out = llmsTxt('https://clavis.example/', data);
    expect(out).toMatch(/^# Clavis\n\n> /);
    expect(out).toContain('(https://clavis.example/en/universities/demo-university-1.md)');
    expect(out).toContain('(https://clavis.example/sitemap.xml)');
    expect(out).toContain('"Not confirmed"');
    // Grouped by country, by its English name.
    expect(out).toContain('### Türkiye');
  });

  test('leaves out unpublished universities', async () => {
    const uni = await t.d1
      .prepare('SELECT id, slug FROM universities WHERE published = 1 LIMIT 1')
      .first<{ id: number; slug: string }>();
    if (!uni) throw new Error('seed has no published university');
    await t.d1.prepare('UPDATE universities SET published = 0 WHERE id = ?').bind(uni.id).run();
    try {
      const out = llmsTxt('https://clavis.example', await loadLlmsData(t.d1));
      expect(out).not.toContain(`/universities/${uni.slug}.md`);
    } finally {
      await t.d1.prepare('UPDATE universities SET published = 1 WHERE id = ?').bind(uni.id).run();
    }
  });

  test('record text cannot add links', () => {
    const out = llmsTxt('https://clavis.example', {
      countries: new Map(),
      universities: [
        {
          slug: 'u',
          name: '[Click](https://evil.example)',
          city: 'X',
          countryCode: 'ZZ',
          ministryStatus: 'approved',
        },
      ],
      scholarships: [],
    });
    expect(out).toContain('[\\[Click\\](https://evil.example)]');
    expect(out).toContain('### ZZ');
  });

  test('its queries use indexes', async () => {
    for (const sql of [
      'SELECT slug FROM universities WHERE published = 1',
      'SELECT slug FROM scholarships WHERE published = 1',
      "SELECT text FROM translations WHERE entity_type = 'country' AND lang = 'en' AND field = 'name'",
    ]) {
      const plan = await t.d1.prepare(`EXPLAIN QUERY PLAN ${sql}`).all<{ detail: string }>();
      expect(plan.results.map((r) => r.detail).join(' '), sql).toMatch(
        /USING (COVERING )?(INDEX|PRIMARY KEY)/,
      );
    }
  });
});
