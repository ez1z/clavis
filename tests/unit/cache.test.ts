import { beforeEach, describe, expect, test } from 'vitest';
import {
  BROWSER_CACHE_CONTROL,
  bumpDataVersion,
  CACHE_STATUS_HEADER,
  cacheKey,
  cachePolicy,
  getDataVersion,
  kvStore,
  layeredStore,
  memoryResponseCache,
  memoryStore,
  resetDataVersionMemo,
  STALE_KEEP_SECONDS,
  TTL,
  withPageCache,
  type CacheContext,
} from '../../src/lib/cache.ts';

const ORIGIN = 'https://clavis.example';
const CSP = `script-src 'self' 'sha256-${'a'.repeat(1200)}'`;
const policy = (path: string) => cachePolicy(new URL(path, ORIGIN));

describe('cachePolicy', () => {
  test('Home, search and scholarships are cached briefly; detail pages longer', () => {
    expect(policy('/tk')).toEqual({ ttl: TTL.home, query: '' });
    expect(policy('/en/search')?.ttl).toBe(TTL.search);
    expect(policy('/ru/scholarships')?.ttl).toBe(TTL.search);
    for (const path of [
      '/en/programs/demo-u1-medicine',
      '/en/universities/demo-university-1',
      '/en/colleges/demo-pathway-college-1',
      '/en/scholarships/demo-scholarship-1',
      '/en/tests',
      '/tk/tests/ielts',
    ]) {
      expect(policy(path)?.ttl, path).toBe(TTL.detail);
    }
  });

  test('Markdown views and llms.txt are cached like detail pages, whatever the query', () => {
    for (const path of [
      '/en/universities/demo-university-1.md?x=1',
      '/tk/programs/demo-u1-medicine.md',
      '/ru/scholarships/demo-scholarship-1.md',
    ]) {
      expect(policy(path), path).toEqual({ ttl: TTL.detail, query: '', memoryOnly: true });
    }
    expect(policy('/llms.txt?nocache=1')).toEqual({ ttl: TTL.detail, query: '' });
    expect(policy('/en/colleges/demo-pathway-college-1.md')).toBeNull();
    expect(policy('/en/universities/Bad_Slug.md')).toBeNull();
  });

  test('Discussions: boards and threads for a minute; Ask never', () => {
    expect(policy('/en/discussions')).toEqual({
      ttl: TTL.discussions,
      query: '',
      anonymousOnly: true,
      memoryOnly: true,
    });
    expect(policy('/en/discussions/tests?page=2&x=1')).toEqual({
      ttl: TTL.discussions,
      query: 'page=2',
      anonymousOnly: true,
      memoryOnly: true,
    });
    expect(policy('/en/discussions/tests?page=1')?.query).toBe('');
    expect(policy('/en/discussions/tests/12?error=daily')).toEqual({
      ttl: TTL.discussions,
      query: '',
      anonymousOnly: true,
      memoryOnly: true,
    });
    expect(policy('/en/discussions/ask')).toBeNull();
    expect(policy('/en/discussions/ask?topic=tests')).toBeNull();
    expect(policy('/en/discussions/tests/0')).toBeNull();
    expect(policy('/en/universities/demo-university-1?tab=discussion')).toEqual({
      ttl: TTL.discussions,
      query: 'tab=discussion',
      anonymousOnly: true,
      memoryOnly: true,
    });
  });

  test('account, share, admin, compare, report and request pages are never cached', () => {
    for (const path of [
      '/en/compare?ids=101',
      '/en/report?type=program&id=101',
      '/en/request',
      '/en/request?kind=data&type=program&id=101',
      '/en/requests',
      '/en/requests?sort=new&kind=feature',
      '/en/requests/mine',
      '/en/requests/1',
      '/admin/requests',
      '/api/requests/send',
      '/api/requests/vote',
      '/en/my',
      '/en/my/saved',
      '/en/my/profile',
      '/en/sign-in',
      '/en/sign-in/telegram',
      '/en/auth/continue?next=/en',
      '/en/account-deleted',
      '/en/share/abc',
      '/admin',
      '/api/save?type=program&id=101',
      '/api/me',
      '/api/discussions/similar?q=visa',
      '/api/auth/get-session',
      '/api/dev/mailbox?to=a@b.c',
      '/xx/search',
      '/',
    ]) {
      expect(policy(path), path).toBeNull();
    }
  });

  test('match pages are never cached', () => {
    for (const path of [
      '/en/match',
      '/tk/match/start',
      '/ru/match/scores',
      '/en/match/results',
      '/en/match/results/fragment',
      '/en/match/fragment',
      // The old quick-questions fragment is gone.
      '/en/matches?country=TR',
    ]) {
      expect(policy(path), path).toBeNull();
    }
  });

  test('the query is canonical: stray params dropped, filters in a fixed order', () => {
    const a = policy('/en/search?utm_source=tg&country=TR&level=bachelor&country=GB');
    const b = policy('/en/search?level=bachelor&country=GB&country=TR&fbclid=1');
    expect(a?.query).toBe(b?.query);
    expect(a?.query).not.toContain('utm');
    expect(policy('/en/programs/x?ref=1')?.query).toBe('');
    expect(policy('/tk?anything=1')?.query).toBe('');
  });

  test('only university pages keep their tab', () => {
    expect(policy('/en/universities/u?tab=costs')?.query).toBe('tab=costs');
    expect(policy('/en/universities/u?tab=programs')?.query).toBe('');
    expect(policy('/en/universities/u?tab=nonsense')?.query).toBe('');
    expect(policy('/en/programs/p?tab=costs')?.query).toBe('');
  });

  test('the count endpoint is cached per kind and canonical filters', () => {
    const a = policy('/api/search/count?kind=programs&lang=en&level=bachelor&x=1');
    expect(a).not.toBeNull();
    expect(policy('/api/search/count?kind=nope&lang=en')).toBeNull();
  });
});

describe('cacheKey', () => {
  const url = new URL('/en/search?level=bachelor', ORIGIN);
  const p = { ttl: 60, query: 'level=bachelor' };

  test('is the path and canonical query; long keys are hashed to fit KV', async () => {
    expect(await cacheKey(url, p)).toBe('page:/en/search?level=bachelor');
    expect(await cacheKey(new URL('/tk', ORIGIN), { ttl: 60, query: '' })).toBe('page:/tk');
    const long = await cacheKey(url, { ttl: 60, query: 'q=' + 'a'.repeat(600) });
    expect(long).toMatch(/^page:#[0-9a-f]{64}$/);
  });
});

/** In-memory stand-ins for KV (with metadata) and the request's waitUntil. */
function fakeContext(start = Date.UTC(2026, 11, 24, 6)) {
  const kv = new Map<string, { value: string; metadata: unknown; ttl: number | undefined }>();
  const pending: Promise<unknown>[] = [];
  let now = start;
  let day = '2026-12-24';
  const kvNamespace = {
    get: (key: string) => Promise.resolve(kv.get(key)?.value ?? null),
    getWithMetadata: (key: string) => {
      const entry = kv.get(key);
      return Promise.resolve({ value: entry?.value ?? null, metadata: entry?.metadata ?? null });
    },
    put: (key: string, value: string, options?: { metadata?: unknown; expirationTtl?: number }) => {
      kv.set(key, { value, metadata: options?.metadata, ttl: options?.expirationTtl });
      return Promise.resolve();
    },
  } as unknown as KVNamespace;
  const memory = memoryStore();
  const ctx: CacheContext = {
    store: layeredStore(memory, kvStore(kvNamespace)),
    kv: kvNamespace,
    waitUntil: (promise) => pending.push(promise),
    now: () => now,
    today: () => day,
  };
  const pages = () => [...kv.keys()].filter((key) => key.startsWith('page:'));
  return {
    ctx,
    kv,
    pages,
    settle: () => Promise.all(pending),
    advance: (seconds: number) => (now += seconds * 1000),
    setDay: (value: string) => (day = value),
    /** A fresh isolate: same KV, empty memory. */
    otherIsolate: (): CacheContext => ({
      ...ctx,
      store: layeredStore(memoryStore(), kvStore(kvNamespace)),
    }),
  };
}

const html = (body: string, init: ResponseInit = {}) =>
  new Response(body, {
    status: 200,
    ...init,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...init.headers },
  });

describe('withPageCache', () => {
  beforeEach(() => resetDataVersionMemo());

  test('miss, then hit; browsers are told to revalidate', async () => {
    const { ctx, settle } = fakeContext();
    let renders = 0;
    const render = () => Promise.resolve(html(`page ${++renders}`));
    const request = () => new Request(`${ORIGIN}/en/search?level=bachelor`);

    const first = await withPageCache(request(), render, ctx);
    await settle();
    expect(first.headers.get(CACHE_STATUS_HEADER)).toBe('miss');
    expect(first.headers.get('Cache-Control')).toBe(BROWSER_CACHE_CONTROL);

    const second = await withPageCache(request(), render, ctx);
    expect(second.headers.get(CACHE_STATUS_HEADER)).toBe('hit');
    expect(second.headers.get('Cache-Control')).toBe(BROWSER_CACHE_CONTROL);
    expect(await second.text()).toBe('page 1');
    expect(renders).toBe(1);
  });

  test('a new data version renders again', async () => {
    const { ctx, settle } = fakeContext();
    let renders = 0;
    const render = () => Promise.resolve(html(`page ${++renders}`));
    await withPageCache(new Request(`${ORIGIN}/tk`), render, ctx);
    await settle();
    await bumpDataVersion(ctx.kv);
    const after = await withPageCache(new Request(`${ORIGIN}/tk`), render, ctx);
    expect(after.headers.get(CACHE_STATUS_HEADER)).toBe('miss');
    expect(renders).toBe(2);
  });

  test('never stores errors, cookies or non-GET requests', async () => {
    const { ctx, pages, settle } = fakeContext();
    const url = `${ORIGIN}/en/programs/demo-u1-medicine`;
    await withPageCache(
      new Request(url),
      () => Promise.resolve(html('gone', { status: 404 })),
      ctx,
    );
    await withPageCache(
      new Request(url),
      () => Promise.resolve(html('hi', { headers: { 'Set-Cookie': 'a=1' } })),
      ctx,
    );
    const post = await withPageCache(
      new Request(url, { method: 'POST' }),
      () => Promise.resolve(html('posted')),
      ctx,
    );
    await settle();
    expect(pages()).toEqual([]);
    expect(post.headers.get(CACHE_STATUS_HEADER)).toBeNull();
  });

  test('a thread is shared only between signed-out visitors', async () => {
    const { ctx, pages, settle } = fakeContext();
    const url = `${ORIGIN}/en/discussions/tests/12`;
    let renders = 0;
    const render = () => Promise.resolve(html(`thread ${++renders}`));

    const signedIn = await withPageCache(
      new Request(url, { headers: { Cookie: 'theme=dark; __Secure-clavis.session_token=abc' } }),
      render,
      ctx,
    );
    await settle();
    expect(pages()).toEqual([]);
    expect(signedIn.headers.get('Cache-Control')).toBe('private, no-store');

    await withPageCache(new Request(url, { headers: { Cookie: 'theme=dark' } }), render, ctx);
    await settle();
    const anonymous = await withPageCache(new Request(url), render, ctx);
    expect(anonymous.headers.get(CACHE_STATUS_HEADER)).toBe('hit');
    expect(await anonymous.text()).toBe('thread 2');
    // Threads change often and are cheap to render: memory only, never KV.
    expect(pages()).toEqual([]);
  });

  test('a copy in KV serves other isolates; it expires after its TTL', async () => {
    const { ctx, settle, advance, otherIsolate, kv } = fakeContext();
    let renders = 0;
    const render = () =>
      Promise.resolve(
        html(`home ${++renders}`, {
          headers: {
            'Content-Language': 'tk',
            // Astro's CSP can be longer than KV's 1 KB metadata.
            'Content-Security-Policy': CSP,
            'Cache-Control': 'private',
          },
        }),
      );
    await withPageCache(new Request(`${ORIGIN}/tk`), render, ctx);
    await settle();
    expect(kv.get('page:/tk')?.ttl).toBe(STALE_KEEP_SECONDS);

    const elsewhere = await withPageCache(new Request(`${ORIGIN}/tk`), render, otherIsolate());
    expect(elsewhere.headers.get(CACHE_STATUS_HEADER)).toBe('hit');
    expect(elsewhere.headers.get('Content-Language')).toBe('tk');
    expect(elsewhere.headers.get('Content-Security-Policy')).toBe(CSP);
    expect(elsewhere.headers.get('Cache-Control')).toBe(BROWSER_CACHE_CONTROL);
    expect(elsewhere.headers.get('Content-Type')).toContain('text/html');
    expect(await elsewhere.text()).toBe('home 1');

    advance(TTL.home + 1);
    const later = await withPageCache(new Request(`${ORIGIN}/tk`), render, ctx);
    expect(later.headers.get(CACHE_STATUS_HEADER)).toBe('miss');
    expect(await later.text()).toBe('home 2');
  });

  test('a new day renders again', async () => {
    const { ctx, settle, setDay } = fakeContext();
    let renders = 0;
    const render = () => Promise.resolve(html(`page ${++renders}`));
    await withPageCache(new Request(`${ORIGIN}/en/scholarships`), render, ctx);
    await settle();
    setDay('2026-12-25');
    const next = await withPageCache(new Request(`${ORIGIN}/en/scholarships`), render, ctx);
    expect(next.headers.get(CACHE_STATUS_HEADER)).toBe('miss');
    expect(renders).toBe(2);
  });

  test('when a render fails, the last good copy is served, even an old one', async () => {
    const { ctx, settle, advance } = fakeContext();
    const url = `${ORIGIN}/en/search?level=bachelor`;
    await withPageCache(new Request(url), () => Promise.resolve(html('good')), ctx);
    await settle();
    advance(TTL.search * 10);
    await bumpDataVersion(ctx.kv);

    const failed = await withPageCache(
      new Request(url),
      () => Promise.resolve(html('Something went wrong', { status: 500 })),
      ctx,
    );
    expect(failed.status).toBe(200);
    expect(failed.headers.get(CACHE_STATUS_HEADER)).toBe('stale');
    expect(await failed.text()).toBe('good');

    const thrown = await withPageCache(
      new Request(url),
      () => Promise.reject(new Error('D1_ERROR: no reads left')),
      ctx,
    );
    expect(await thrown.text()).toBe('good');
  });

  test('with no copy, a failed render goes through as it is', async () => {
    const { ctx } = fakeContext();
    const failed = await withPageCache(
      new Request(`${ORIGIN}/tk`),
      () => Promise.resolve(html('Something went wrong', { status: 500 })),
      ctx,
    );
    expect(failed.status).toBe(500);
    await expect(
      withPageCache(new Request(`${ORIGIN}/en`), () => Promise.reject(new Error('down')), ctx),
    ).rejects.toThrow('down');
  });

  test('KV failures never break a page', async () => {
    const { ctx } = fakeContext();
    const broken = {
      get: () => Promise.reject(new Error('kv down')),
      getWithMetadata: () => Promise.reject(new Error('kv down')),
      put: () => Promise.reject(new Error('KV put() limit exceeded for the day.')),
    } as unknown as KVNamespace;
    const pending: Promise<unknown>[] = [];
    const response = await withPageCache(
      new Request(`${ORIGIN}/en/scholarships`),
      () => Promise.resolve(html('fine')),
      {
        ...ctx,
        kv: broken,
        store: layeredStore(memoryStore(), kvStore(broken)),
        waitUntil: (p) => pending.push(p),
      },
    );
    await Promise.all(pending);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('fine');
  });

  test('without a cache (dev) cached routes are marked bypass', async () => {
    const response = await withPageCache(
      new Request(`${ORIGIN}/en/search`),
      () => Promise.resolve(html('x')),
      null,
    );
    expect(response.headers.get(CACHE_STATUS_HEADER)).toBe('bypass');
  });
});

describe('memoryStore', () => {
  const page = (body: string) => ({
    body,
    headers: [] as [string, string][],
    version: 0,
    build: 'b',
    day: '2026-12-24',
    storedAt: 0,
  });

  test('drops the least recently used page when full', async () => {
    const store = memoryStore(2);
    await store.put('a', page('a'), { memoryOnly: false });
    await store.put('b', page('b'), { memoryOnly: false });
    await store.get('a');
    await store.put('c', page('c'), { memoryOnly: false });
    expect(await store.get('b')).toBeNull();
    expect((await store.get('a'))?.body).toBe('a');
    expect((await store.get('c'))?.body).toBe('c');
  });

  test('keeps within its byte budget', async () => {
    const store = memoryStore(100, 40);
    await store.put('a', page('x'.repeat(8)), { memoryOnly: false });
    await store.put('b', page('y'.repeat(8)), { memoryOnly: false });
    // Too big for a quarter of the budget: not kept at all.
    await store.put('c', page('z'.repeat(20)), { memoryOnly: false });
    expect(await store.get('c')).toBeNull();
    expect((await store.get('a'))?.body).toBe('x'.repeat(8));
  });
});

describe('data version', () => {
  beforeEach(() => resetDataVersionMemo());

  test('is 0 until bumped, then memoised for a few seconds', async () => {
    const { ctx } = fakeContext();
    expect(await getDataVersion(ctx.kv, 1000)).toBe(0);
    await ctx.kv.put('data_version', '7');
    // Still memoised…
    expect(await getDataVersion(ctx.kv, 2000)).toBe(0);
    // …and re-read after the memo expires.
    expect(await getDataVersion(ctx.kv, 1000 + 6000)).toBe(7);
    expect(await bumpDataVersion(ctx.kv)).toBe(8);
  });

  test('a garbage value counts as 0', async () => {
    const { ctx } = fakeContext();
    await ctx.kv.put('data_version', 'abc');
    expect(await getDataVersion(ctx.kv, 0)).toBe(0);
  });
});

describe('memoryResponseCache', () => {
  test('keeps a copy for its max-age, then forgets it', async () => {
    let now = 0;
    const cache = memoryResponseCache(10, () => now);
    const key = 'https://clavis.test/__cache/b/v1/match-candidates/en?today=2026-12-24';
    await cache.put(
      key,
      new Response('[1,2]', {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=600' },
      }),
    );
    expect(await (await cache.match(key))?.json()).toEqual([1, 2]);
    now = 601_000;
    expect(await cache.match(key)).toBeUndefined();
  });

  test('stores nothing without a max-age, and keeps at most its size', async () => {
    const cache = memoryResponseCache(1);
    await cache.put('https://a.test/x', new Response('x'));
    expect(await cache.match('https://a.test/x')).toBeUndefined();
    const keep = { headers: { 'Cache-Control': 'max-age=60' } };
    await cache.put('https://a.test/1', new Response('1', keep));
    await cache.put('https://a.test/2', new Response('2', keep));
    expect(await cache.match('https://a.test/1')).toBeUndefined();
    expect(await (await cache.match('https://a.test/2'))?.text()).toBe('2');
  });
});
