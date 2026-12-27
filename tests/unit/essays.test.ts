/**
 * Essays against a local D1 with the demo seed.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTranslations } from '../../src/i18n/index.ts';
import { deleteAccount, ensureProfile } from '../../src/lib/account.ts';
import { essays, user } from '../../src/lib/db/schema.ts';
import {
  countWords,
  createEssay,
  deleteEssay,
  essayFieldsSchema,
  getEssay,
  listEssays,
  listItemEssays,
  MAX_ESSAYS,
  newEssaySchema,
  saveEssay,
  type EssayFields,
} from '../../src/lib/essays.ts';
import { wordsText } from '../../src/lib/essays-view.ts';
import { deleteItem, trackTarget } from '../../src/lib/tracker.ts';
import { createTestDb, type TestDb } from './db/test-db.ts';

let t: TestDb;
let n = 0;

beforeAll(async () => {
  t = await createTestDb();
}, 60_000);
afterAll(async () => t?.dispose());

async function newUser(): Promise<string> {
  const id = `essay-user-${++n}`;
  await t.db.insert(user).values({ id, name: '', email: `${id}@mail.test`, emailVerified: true });
  await ensureProfile(t.db, id, 'en');
  return id;
}

function fields(over: Partial<EssayFields> = {}): EssayFields {
  return {
    title: 'Personal statement',
    prompt: null,
    wordLimit: null,
    trackerItemId: null,
    body: '',
    ...over,
  };
}

async function newEssay(userId: string, over: Partial<EssayFields> = {}): Promise<number> {
  const created = await createEssay(t.db, userId, { ...fields(), ...over });
  if (!created.ok) throw new Error(created.error);
  if (over.body) await saveEssay(t.db, userId, created.id, fields(over));
  return created.id;
}

describe('countWords and wordsText', () => {
  it('counts runs that hold a letter or digit, in any script', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('  Hello,   world!\n\nNew line ')).toBe(4);
    expect(countWords('— • - 2027')).toBe(1);
    expect(countWords('Men Türkmenistandan. Я из Туркменистана.')).toBe(5);
  });

  it('shows the count against the limit, and how far over it is', () => {
    const en = getTranslations('en');
    expect(wordsText(en, 1, null)).toBe('1 word');
    expect(wordsText(en, 300, 650)).toBe('300 of 650 words');
    expect(wordsText(en, 700, 650)).toBe('700 of 650 words · 50 words over the limit');
    expect(wordsText(getTranslations('ru'), 5, null)).toBe('5 слов');
  });
});

describe('form input', () => {
  it('reads empty optional fields as none and normalises line breaks', () => {
    const parsed = essayFieldsSchema.parse({
      title: '  Why us  ',
      prompt: '   ',
      wordLimit: '',
      trackerItemId: '',
      body: 'One.\r\nTwo.\rThree.',
    });
    expect(parsed).toEqual({
      title: 'Why us',
      prompt: null,
      wordLimit: null,
      trackerItemId: null,
      body: 'One.\nTwo.\nThree.',
    });
    expect(
      newEssaySchema.parse({ title: 'A', wordLimit: '650', trackerItemId: '7' }),
    ).toMatchObject({ wordLimit: 650, trackerItemId: 7, prompt: null });
  });

  it('refuses an empty name, a silly limit and an over-long essay', () => {
    expect(newEssaySchema.safeParse({ title: '  ' }).success).toBe(false);
    expect(newEssaySchema.safeParse({ title: 'A', wordLimit: '0' }).success).toBe(false);
    expect(newEssaySchema.safeParse({ title: 'A', wordLimit: '99999' }).success).toBe(false);
    expect(essayFieldsSchema.safeParse({ ...fields(), body: 'x'.repeat(15_001) }).success).toBe(
      false,
    );
  });
});

describe('essays', () => {
  it('belong to their writer only', async () => {
    const alice = await newUser();
    const bob = await newUser();
    const id = await newEssay(alice, { body: 'Hello there.' });

    expect(await getEssay(t.db, bob, id)).toBeNull();
    expect(await saveEssay(t.db, bob, id, fields({ body: 'Taken over' }))).toBe(false);
    expect(await deleteEssay(t.db, bob, id)).toBe(false);
    expect(await listEssays(t.db, bob)).toEqual([]);

    const essay = await getEssay(t.db, alice, id);
    expect(essay).toMatchObject({ title: 'Personal statement', body: 'Hello there.', words: 2 });
    expect(await deleteEssay(t.db, alice, id)).toBe(true);
    expect(await getEssay(t.db, alice, id)).toBeNull();
  });

  it("links only to the writer's own tracked application, and outlives it", async () => {
    const alice = await newUser();
    const bob = await newUser();
    const tracked = await trackTarget(t.db, alice, { type: 'program', id: 101 });
    if (!tracked.ok) throw new Error('track failed');

    expect(await createEssay(t.db, bob, { ...fields(), trackerItemId: tracked.id })).toEqual({
      ok: false,
      error: 'notFound',
    });
    const id = await newEssay(alice, { trackerItemId: tracked.id });
    expect((await listItemEssays(t.db, alice, tracked.id)).map((e) => e.id)).toEqual([id]);
    expect(await listItemEssays(t.db, bob, tracked.id)).toEqual([]);

    // Stopping tracking keeps the essay, now linked to nothing.
    expect(await deleteItem(t.db, alice, tracked.id)).toBe(true);
    expect((await getEssay(t.db, alice, id))?.trackerItemId).toBeNull();
  });

  it(`stops at ${MAX_ESSAYS} essays per account`, async () => {
    const alice = await newUser();
    await t.db
      .insert(essays)
      .values(Array.from({ length: MAX_ESSAYS }, (_, i) => ({ userId: alice, title: `E${i}` })));
    expect(await createEssay(t.db, alice, fields())).toEqual({ ok: false, error: 'limit' });
  });

  it('go when the account is deleted', async () => {
    const alice = await newUser();
    const id = await newEssay(alice, { body: 'Mine.' });
    await deleteAccount(t.db, alice);
    expect(await t.db.select().from(essays).where(eq(essays.id, id))).toEqual([]);
  });
});
