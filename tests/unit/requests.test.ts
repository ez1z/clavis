/**
 * Requests against a local D1 with the demo seed: reading the form, the
 * five-a-day limit, private and public, the board, votes, My requests,
 * account deletion, and the copy of old mistake reports (migration 0019).
 * Seed facts: program 101 is published; program 105 is unpublished.
 */
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureProfile } from '../../src/lib/account.ts';
import { mistakeReports, requests, requestVotes, user } from '../../src/lib/db/schema.ts';
import {
  BOARD_PAGE,
  cleanHttpsUrl,
  cleanSitePath,
  createRequest,
  getRequest,
  inputError,
  listBoard,
  listMine,
  REQUESTS_PER_DAY,
  requestInputSchema,
  voteRequest,
  type RequestInput,
} from '../../src/lib/requests.ts';
import { createTestDb, type TestDb } from './db/test-db.ts';

let t: TestDb;
let n = 0;

async function newUser(): Promise<string> {
  const id = `requester-${++n}`;
  await t.db.insert(user).values({ id, name: '', email: `${id}@mail.test`, emailVerified: true });
  await ensureProfile(t.db, id, 'en');
  return id;
}

function input(patch: Record<string, unknown> = {}): RequestInput {
  return requestInputSchema.parse({
    kind: 'feature',
    visibility: 'public',
    title: 'Show dormitory prices',
    body: 'It would help to compare costs.',
    ...patch,
  });
}

async function send(userId: string, patch: Record<string, unknown> = {}): Promise<number> {
  const result = await createRequest(t.db, userId, 'en', input(patch));
  if (!result.ok) throw new Error(`send failed: ${result.error}`);
  return result.id;
}

beforeAll(async () => {
  t = await createTestDb();
}, 60_000);
afterAll(async () => {
  await t.dispose();
});

describe('reading the form', () => {
  it('trims text, keeps private by default and only the fields the kind uses', () => {
    const parsed = requestInputSchema.parse({
      kind: 'data',
      title: '  Tuition   is wrong ',
      body: ' Line one\r\nLine two \u0007',
      field: 'tuition',
      proposedValue: ' $4,200 ',
      sourceUrl: 'https://www.um.edu.my/fees',
      pagePath: '/en/programs/x',
      entityType: 'program',
      entityId: '101',
    });
    expect(parsed).toEqual({
      kind: 'data',
      visibility: 'private',
      title: 'Tuition is wrong',
      body: 'Line one\nLine two',
      field: 'tuition',
      proposedValue: '$4,200',
      sourceUrl: 'https://www.um.edu.my/fees',
      pagePath: null,
      entityType: 'program',
      entityId: 101,
    });
  });

  it('drops a record and fields that a kind does not use', () => {
    const parsed = requestInputSchema.parse({
      kind: 'feature',
      title: 'Dark mode on Telegram',
      field: 'tuition',
      proposedValue: 'x',
      sourceUrl: 'https://example.com/a',
      entityType: 'program',
      entityId: '101',
    });
    expect(parsed).toMatchObject({
      field: null,
      proposedValue: null,
      sourceUrl: null,
      entityType: null,
      entityId: null,
    });
  });

  it('gives "wrong info" a field even when none was picked, and empty strings become null', () => {
    const parsed = requestInputSchema.parse({
      kind: 'data',
      title: 'Deadline moved',
      field: '',
      sourceUrl: '',
      entityType: '',
      entityId: '',
    });
    expect(parsed).toMatchObject({ field: 'other', sourceUrl: null, entityType: null });
  });

  it('accepts https links only, without a user name or password', () => {
    expect(cleanHttpsUrl('https://bilim.gov.tm/reyting')).toBe('https://bilim.gov.tm/reyting');
    for (const bad of [
      'http://example.com',
      'javascript:alert(1)',
      'https://user:pass@example.com',
      'https://localhost/x',
      'ftp://example.com',
      'not a link',
      `https://example.com/${'a'.repeat(600)}`,
    ]) {
      expect(cleanHttpsUrl(bad), bad).toBeNull();
    }
    const result = requestInputSchema.safeParse({
      kind: 'missing',
      title: 'Add a university',
      sourceUrl: 'http://example.com',
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(inputError(result.error)).toBe('url');
  });

  it('keeps only the path of a pasted page address and refuses other sites', () => {
    expect(cleanSitePath('https://clavis.example/tk/search?q=x')).toBe('/tk/search?q=x');
    expect(cleanSitePath('/ru/programs/a')).toBe('/ru/programs/a');
    expect(cleanSitePath('//evil.example/x')).toBeNull();
    expect(cleanSitePath('javascript:alert(1)')).toBeNull();
    expect(
      requestInputSchema.parse({
        kind: 'broken',
        title: 'Page fails',
        pagePath: 'https://elsewhere.example/tk/x',
      }).pagePath,
    ).toBe('/tk/x');
  });

  it('refuses a short title, unknown kind or visibility, and over-long text', () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ kind: 'feature', title: 'Hi' }, 'title'],
      [{ kind: 'feature', title: 'x'.repeat(121) }, 'long'],
      [{ kind: 'feature', title: 'Long enough', body: 'x'.repeat(2001) }, 'long'],
      [{ kind: 'spam', title: 'Long enough' }, 'invalid'],
      [{ kind: 'feature', title: 'Long enough', visibility: 'everyone' }, 'invalid'],
    ];
    for (const [value, error] of cases) {
      const result = requestInputSchema.safeParse(value);
      expect(result.success, JSON.stringify(value)).toBe(false);
      if (!result.success) expect(inputError(result.error)).toBe(error);
    }
  });
});

describe('sending', () => {
  it(`stores up to ${REQUESTS_PER_DAY} a day, then refuses the next one`, async () => {
    const sender = await newUser();
    const now = new Date('2026-12-27T10:00:00Z');
    for (let i = 0; i < REQUESTS_PER_DAY; i++) {
      const result = await createRequest(t.db, sender, 'en', input(), now);
      expect(result.ok).toBe(true);
    }
    expect(await createRequest(t.db, sender, 'en', input(), now)).toEqual({
      ok: false,
      error: 'daily',
    });
    // A day later the limit has passed.
    const tomorrow = new Date(now.getTime() + 86_400_001);
    expect((await createRequest(t.db, sender, 'en', input(), tomorrow)).ok).toBe(true);
  });

  it('refuses a fix about an unpublished record', async () => {
    const sender = await newUser();
    const draft = input({
      kind: 'data',
      title: 'Fee is wrong',
      entityType: 'program',
      entityId: 105,
    });
    expect(await createRequest(t.db, sender, 'en', draft)).toEqual({ ok: false, error: 'target' });
    const live = input({
      kind: 'data',
      title: 'Fee is wrong',
      entityType: 'program',
      entityId: 101,
    });
    const created = await createRequest(t.db, sender, 'en', live);
    expect(created.ok).toBe(true);
  });
});

describe('who sees what', () => {
  it('private: the sender and admins only; public: everyone; hidden: off the board', async () => {
    const sender = await newUser();
    const other = await newUser();
    const privateId = await send(sender, { visibility: 'private', title: 'Private request' });
    const publicId = await send(sender, { visibility: 'public', title: 'Public request' });

    expect(await getRequest(t.db, 'en', privateId, null)).toBeNull();
    expect(await getRequest(t.db, 'en', privateId, { id: other, admin: false })).toBeNull();
    expect(await getRequest(t.db, 'en', privateId, { id: sender, admin: false })).toMatchObject({
      mine: true,
      canVote: false,
    });
    expect(await getRequest(t.db, 'en', privateId, { id: other, admin: true })).not.toBeNull();

    expect(await getRequest(t.db, 'en', publicId, null)).toMatchObject({
      title: 'Public request',
      canVote: true,
    });

    await t.db.update(requests).set({ hidden: true }).where(eq(requests.id, publicId));
    expect(await getRequest(t.db, 'en', publicId, null)).toBeNull();
    expect(await getRequest(t.db, 'en', publicId, { id: sender, admin: false })).not.toBeNull();
    const board = await listBoard(t.db, { sort: 'new', kind: null, page: 0 }, null);
    expect(board.items.map((r) => r.id)).not.toContain(publicId);
    expect(board.items.map((r) => r.id)).not.toContain(privateId);
  });

  it('shows the record a fix is about', async () => {
    const sender = await newUser();
    const id = await send(sender, {
      kind: 'data',
      title: 'Fee on this program',
      entityType: 'program',
      entityId: 101,
      field: 'tuition',
    });
    const view = await getRequest(t.db, 'en', id, null);
    expect(view?.target?.path).toMatch(/^\/programs\//);
    expect(view?.field).toBe('tuition');
  });
});

describe('the board and votes', () => {
  it('orders by votes, filters by kind, pages, and counts one vote per student', async () => {
    const sender = await newUser();
    const [a, b, c] = [await newUser(), await newUser(), await newUser()];
    const popular = await send(sender, { kind: 'translation', title: 'Fix a Turkmen word' });
    const quiet = await send(sender, { kind: 'translation', title: 'Another Turkmen word' });

    expect(await voteRequest(t.db, sender, popular, true)).toEqual({ ok: false, error: 'own' });
    expect(await voteRequest(t.db, a, popular, true)).toEqual({ ok: true, count: 1 });
    expect(await voteRequest(t.db, a, popular, true)).toEqual({ ok: true, count: 1 });
    expect(await voteRequest(t.db, b, popular, true)).toEqual({ ok: true, count: 2 });
    expect(await voteRequest(t.db, c, quiet, true)).toEqual({ ok: true, count: 1 });
    expect(await voteRequest(t.db, c, quiet, false)).toEqual({ ok: true, count: 0 });

    const board = await listBoard(t.db, { sort: 'top', kind: 'translation', page: 0 }, a);
    expect(board.items.map((r) => r.id).slice(0, 2)).toEqual([popular, quiet]);
    expect(board.items[0]).toMatchObject({ voteCount: 2, voted: true, mine: false });
    expect(board.items.every((r) => r.kind === 'translation')).toBe(true);

    const mineView = await listBoard(t.db, { sort: 'top', kind: 'translation', page: 0 }, sender);
    expect(mineView.items[0]?.mine).toBe(true);

    const privateId = await send(sender, { visibility: 'private', title: 'Not for votes' });
    expect(await voteRequest(t.db, a, privateId, true)).toEqual({ ok: false, error: 'notFound' });
    expect(await voteRequest(t.db, a, 999_999, true)).toEqual({ ok: false, error: 'notFound' });
  });

  it(`shows ${BOARD_PAGE} at a time with a "more" flag`, async () => {
    const now = new Date('2027-01-05T00:00:00Z');
    for (let i = 0; i < BOARD_PAGE + 1; i++) {
      const sender = await newUser();
      await createRequest(t.db, sender, 'en', input({ kind: 'other', title: `Idea ${i}` }), now);
    }
    const first = await listBoard(t.db, { sort: 'new', kind: 'other', page: 0 }, null);
    expect(first.items).toHaveLength(BOARD_PAGE);
    expect(first.more).toBe(true);
    const second = await listBoard(t.db, { sort: 'new', kind: 'other', page: 1 }, null);
    expect(second.items.length).toBeGreaterThan(0);
  });
});

describe('My requests and account deletion', () => {
  it("lists a student's own requests, private ones too, and deleting the account removes them", async () => {
    const sender = await newUser();
    const voter = await newUser();
    const privateId = await send(sender, { visibility: 'private', title: 'Mine, private' });
    const publicId = await send(sender, { visibility: 'public', title: 'Mine, public' });
    await voteRequest(t.db, voter, publicId, true);
    const mine = await listMine(t.db, sender);
    expect(mine.map((r) => r.id).sort()).toEqual([privateId, publicId].sort());

    await t.db.delete(user).where(eq(user.id, sender));
    expect(await t.db.select().from(requests).where(eq(requests.userId, sender))).toEqual([]);
    expect(
      await t.db.select().from(requestVotes).where(eq(requestVotes.requestId, publicId)),
    ).toEqual([]);
  });
});

describe('migration 0019', () => {
  it('copies old mistake reports in as private "wrong info" requests', async () => {
    const fresh = await createTestDb({ seed: false });
    try {
      await fresh.db.insert(mistakeReports).values([
        {
          entityType: 'program',
          entityId: '101',
          message: 'The fee is now\n$4,200 a year.',
          status: 'open',
          createdAt: new Date('2026-12-01T00:00:00Z'),
        },
        { entityType: 'university', entityId: '7', message: 'Fixed already', status: 'resolved' },
        { entityType: 'country', entityId: 'TR', message: 'Odd row', status: 'dismissed' },
      ]);
      const sql = readFileSync(
        new URL('../../migrations/0019_requests.sql', import.meta.url),
        'utf8',
      );
      const copy = sql.split('--> statement-breakpoint').at(-1)?.trim() ?? '';
      expect(copy).toMatch(/^-- Old "Report a mistake"/);
      await fresh.d1.prepare(copy).run();
      const rows = await fresh.db.select().from(requests).orderBy(requests.id);
      expect(rows.map((r) => [r.entityType, r.entityId, r.status, r.title])).toEqual([
        ['program', 101, 'new', 'The fee is now $4,200 a year.'],
        ['university', 7, 'done', 'Fixed already'],
        [null, null, 'declined', 'Odd row'],
      ]);
      expect(
        rows.every((r) => r.kind === 'data' && r.visibility === 'private' && r.userId === null),
      ).toBe(true);
      expect(rows[0]?.body).toBe('The fee is now\n$4,200 a year.');
      expect(rows[0]?.createdAt.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    } finally {
      await fresh.dispose();
    }
  }, 60_000);
});
