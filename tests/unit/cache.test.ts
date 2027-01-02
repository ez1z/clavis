import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  BROWSER_CACHE_CONTROL,
  bumpDataVersion,
  CACHE_STATUS_HEADER,
  cacheApiStore,
  cacheKey,
  cachePolicy,
  DATA_VERSION_KEY,
  getDataVersion,
  layeredStore,
  memoryResponseCache,
  memoryStore,
  pageCacheUrl,
  resetDataVersionMemo,
  STALE_KEEP_SECONDS,
  TTL,
  withPageCache,
  type CacheContext,
} from '../../src/lib/cache.ts';
import { OUT_OF_READS_HEADER } from '../../src/lib/db/limits.ts';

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

  test('is the path and canonical query; long keys are hashed to keep memory small', async () => {
    expect(await cacheKey(url, p)).toBe('page:/en/search?level=bachelor');
    expect(await cacheKey(new URL('/tk', ORIGIN), { ttl: 60, query: '' })).toBe('page:/tk');
    const long = await cacheKey(url, { ttl: 60, query: 'q=' + 'a'.repeat(600) });
    expect(long).toMatch(/^page:#[0-9a-f]{64}$/);
  });
});

interface FakeCacheEntry {
  body: string;
  headers: [string, string][];
}

/** In-memory stand-in for the Workers Cache API, keyed by URL string. */
function fakeCache() {
  const entries = new Map<string, FakeCacheEntry>();
  const keyOf = (request: RequestInfo | URL) =>
    typeof request === 'string' ? request : request instanceof URL ? request.href : request.url;
  const cache = {
    match(request: RequestInfo | URL) {
      const entry = entries.get(keyOf(request));
      if (!entry) return Promise.resolve(undefined);
      return Promise.resolve(new Response(entry.body, { headers: entry.headers }));
    },
    async put(request: RequestInfo | URL, response: Response) {
      entries.set(keyOf(request), {
        body: await response.text(),
        headers: [...response.headers],
      });
    },
  } as unknown as Cache;
  return { cache, entries };
}

/** In-memory stand-ins for Cache API, KV (counting puts) and waitUntil. */
function fakeContext(start = Date.UTC(2026, 11, 24, 6)) {
  const kv = new Map<string, string>();
  let kvPuts = 0;
  let kvGets = 0;
  const pending: Promise<unknown>[] = [];
  let now = start;
  let day = '2026-12-24';
  const kvNamespace = {
    get: (key: string) => {
      kvGets += 1;
      return Promise.resolve(kv.get(key) ?? null);
    },
    put: (key: string, value: string) => {
      kvPuts += 1;
      kv.set(key, value);
      return Promise.resolve();
    },
  } as unknown as KVNamespace;
  const { cache, entries } = fakeCache();
  const memory = memoryStore();
  const ctx: CacheContext = {
    store: layeredStore(memory, cacheApiStore(cache, ORIGIN)),
    kv: kvNamespace,
    waitUntil: (promise) => pending.push(promise),
    now: () => now,
    today: () => day,
  };
  return {
    ctx,
    kv,
    kvNamespace,
    kvPuts: () => kvPuts,
    kvGets: () => kvGets,
    cache,
    entries,
    pages: () => [...entries.keys()],
    settle: () => Promise.all(pending),
    advance: (seconds: number) => (now += seconds * 1000),
    setDay: (value: string) => (day = value),
    /** A fresh isolate: same Cache API, empty memory. */
    otherIsolate: (): CacheContext => ({
      ...ctx,
      store: layeredStore(memoryStore(), cacheApiStore(cache, ORIGIN)),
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
    const { ctx, kvNamespace, settle } = fakeContext();
    let renders = 0;
    const render = () => Promise.resolve(html(`page ${++renders}`));
    await withPageCache(new Request(`${ORIGIN}/tk`), render, ctx);
    await settle();
    await bumpDataVersion(kvNamespace);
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
    // Threads change often and are cheap to render: memory only, never Cache API.
    expect(pages()).toEqual([]);
  });

  test('memoryOnly pages stay in isolate memory and never reach the Cache API', async () => {
    const { ctx, otherIsolate, pages, settle } = fakeContext();
    let renders = 0;
    const mdUrl = `${ORIGIN}/en/universities/demo-university-1.md`;
    const render = () =>
      Promise.resolve(
        new Response(`# uni ${++renders}`, {
          headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
        }),
      );

    const first = await withPageCache(new Request(mdUrl), render, ctx);
    await settle();
    expect(first.headers.get(CACHE_STATUS_HEADER)).toBe('miss');
    expect(pages()).toEqual([]);

    const second = await withPageCache(new Request(mdUrl), render, ctx);
    expect(second.headers.get(CACHE_STATUS_HEADER)).toBe('hit');
    expect(await second.text()).toBe('# uni 1');

    // Another isolate does not see it because it never went to the Cache API.
    const elsewhere = await withPageCache(new Request(mdUrl), render, otherIsolate());
    expect(elsewhere.headers.get(CACHE_STATUS_HEADER)).toBe('miss');
    expect(await elsewhere.text()).toBe('# uni 2');
    expect(pages()).toEqual([]);
  });

  test('Cache API serves other isolates (with 1200-char CSP) and expires after TTL', async () => {
    const { ctx, settle, advance, otherIsolate, entries } = fakeContext();
    let renders = 0;
    const render = () =>
      Promise.resolve(
        html(`home ${++renders}`, {
          headers: {
            'Content-Language': 'tk',
            'Content-Security-Policy': CSP,
            'Cache-Control': 'private',
          },
        }),
      );
    await withPageCache(new Request(`${ORIGIN}/tk`), render, ctx);
    await settle();

    const storedUrl = await pageCacheUrl(ORIGIN, 'page:/tk');
    const storedEntry = entries.get(storedUrl);
    expect(storedEntry).toBeDefined();
    const storedHeaders = new Headers(storedEntry?.headers);
    expect(storedHeaders.get('Cache-Control')).toBe(`public, max-age=${STALE_KEEP_SECONDS}`);
    expect(storedHeaders.has('Set-Cookie')).toBe(false);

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

  test('Cache API key is /__cache/pages/<64-hex>, hides visitor text, has null policy', async () => {
    const { ctx, pages, entries, settle } = fakeContext();
    const secret = 'secret-visitor-query-99';
    await withPageCache(
      new Request(`${ORIGIN}/en/check?q=${secret}`),
      () => Promise.resolve(html('check result')),
      ctx,
    );
    await settle();

    const keys = pages();
    expect(keys).toHaveLength(1);
    const storedUrl = keys[0] ?? '';
    expect(storedUrl).toMatch(/^https:\/\/clavis\.example\/__cache\/pages\/[0-9a-f]{64}$/);
    expect(storedUrl).not.toContain(secret);
    expect(storedUrl).not.toContain('check');
    expect(cachePolicy(new URL(storedUrl))).toBeNull();

    const storedHeaders = new Headers(entries.get(storedUrl)?.headers);
    expect(storedHeaders.get('Cache-Control')).toBe(`public, max-age=${STALE_KEEP_SECONDS}`);
    expect(storedHeaders.has('Set-Cookie')).toBe(false);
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

  test('stale copy is served on failure, including from Cache API in another isolate', async () => {
    const { ctx, kvNamespace, settle, advance, otherIsolate } = fakeContext();
    const url = `${ORIGIN}/en/search?level=bachelor`;
    await withPageCache(new Request(url), () => Promise.resolve(html('good')), ctx);
    await settle();
    advance(TTL.search * 10);
    await bumpDataVersion(kvNamespace);

    const failedSame = await withPageCache(
      new Request(url),
      () => Promise.resolve(html('Something went wrong', { status: 500 })),
      ctx,
    );
    expect(failedSame.status).toBe(200);
    expect(failedSame.headers.get(CACHE_STATUS_HEADER)).toBe('stale');
    expect(await failedSame.text()).toBe('good');

    const failedOther = await withPageCache(
      new Request(url),
      () => Promise.resolve(html('Something went wrong', { status: 500 })),
      otherIsolate(),
    );
    expect(failedOther.status).toBe(200);
    expect(failedOther.headers.get(CACHE_STATUS_HEADER)).toBe('stale');
    expect(await failedOther.text()).toBe('good');

    const thrownOther = await withPageCache(
      new Request(url),
      () => Promise.reject(new Error('D1_ERROR: no reads left')),
      otherIsolate(),
    );
    expect(thrownOther.status).toBe(200);
    expect(thrownOther.headers.get(CACHE_STATUS_HEADER)).toBe('stale');
    expect(await thrownOther.text()).toBe('good');
  });

  test('a copy from an older build stands in only when D1 is out of reads', async () => {
    const { ctx } = fakeContext();
    const url = `${ORIGIN}/en/search?level=bachelor`;
    const key = await cacheKey(new URL(url), policy(url) ?? { ttl: 0, query: '' });
    // Rendered by the deploy before this one, at the same data version and day.
    await ctx.store.put(
      key,
      {
        body: 'old build',
        headers: [['Content-Type', 'text/html']],
        version: await getDataVersion(ctx.kv),
        build: 'an-older-build',
        day: '2026-12-24',
        storedAt: Date.UTC(2026, 11, 24, 5),
      },
      { memoryOnly: false },
    );

    const otherError = await withPageCache(
      new Request(url),
      () => Promise.resolve(html('Something went wrong', { status: 500 })),
      ctx,
    );
    expect(otherError.status).toBe(500);
    await expect(
      withPageCache(new Request(url), () => Promise.reject(new Error('D1_ERROR: busy')), ctx),
    ).rejects.toThrow('busy');

    const outOfReads = await withPageCache(
      new Request(url),
      () =>
        Promise.resolve(
          html('No reads left', { status: 503, headers: { [OUT_OF_READS_HEADER]: '1' } }),
        ),
      ctx,
    );
    expect(outOfReads.status).toBe(200);
    expect(outOfReads.headers.get(CACHE_STATUS_HEADER)).toBe('stale');
    expect(await outOfReads.text()).toBe('old build');

    const thrown = await withPageCache(
      new Request(url),
      () =>
        Promise.reject(
          new Error('Failed query: select 1', {
            cause: new Error(
              "D1_ERROR: Your account has exceeded D1's free tier daily row read limit.",
            ),
          }),
        ),
      ctx,
    );
    expect(thrown.headers.get(CACHE_STATUS_HEADER)).toBe('stale');
    expect(await thrown.text()).toBe('old build');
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

  test('match rejecting, put rejecting and garbage JSON each count as a miss', async () => {
    const { ctx, kvNamespace } = fakeContext();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      // match rejecting
      const pendingMatch: Promise<unknown>[] = [];
      const brokenMatch = {
        match: () => Promise.reject(new Error('cache match failed')),
        put: () => Promise.resolve(),
      } as unknown as Cache;
      const r1 = await withPageCache(
        new Request(`${ORIGIN}/en/scholarships`),
        () => Promise.resolve(html('after match fail')),
        {
          ...ctx,
          kv: kvNamespace,
          store: layeredStore(memoryStore(), cacheApiStore(brokenMatch, ORIGIN)),
          waitUntil: (p) => pendingMatch.push(p),
        },
      );
      await Promise.all(pendingMatch);
      expect(r1.status).toBe(200);
      expect(r1.headers.get(CACHE_STATUS_HEADER)).toBe('miss');
      expect(await r1.text()).toBe('after match fail');

      // put rejecting (memory copy is still kept for the next request in this isolate)
      const pendingPut: Promise<unknown>[] = [];
      const brokenPut = {
        match: () => Promise.resolve(undefined),
        put: () => Promise.reject(new Error('cache put failed')),
      } as unknown as Cache;
      const putStore = layeredStore(memoryStore(), cacheApiStore(brokenPut, ORIGIN));
      const putCtx: CacheContext = {
        ...ctx,
        kv: kvNamespace,
        store: putStore,
        waitUntil: (p) => pendingPut.push(p),
      };
      const r2 = await withPageCache(
        new Request(`${ORIGIN}/en/scholarships`),
        () => Promise.resolve(html('after put fail')),
        putCtx,
      );
      await Promise.all(pendingPut);
      expect(r2.status).toBe(200);
      expect(r2.headers.get(CACHE_STATUS_HEADER)).toBe('miss');
      expect(await r2.text()).toBe('after put fail');

      const r2Hit = await withPageCache(
        new Request(`${ORIGIN}/en/scholarships`),
        () => Promise.resolve(html('should not render')),
        putCtx,
      );
      expect(r2Hit.headers.get(CACHE_STATUS_HEADER)).toBe('hit');
      expect(await r2Hit.text()).toBe('after put fail');

      // garbage JSON (both invalid syntax and malformed shape)
      for (const badBody of ['{not json', JSON.stringify({ body: 123, headers: 'nope' })]) {
        const { cache: badCache, entries: badEntries } = fakeCache();
        const url = new URL('/en/scholarships', ORIGIN);
        const key = await cacheKey(url, { ttl: TTL.search, query: '' });
        badEntries.set(await pageCacheUrl(ORIGIN, key), {
          body: badBody,
          headers: [['Content-Type', 'application/json']],
        });
        const pendingBad: Promise<unknown>[] = [];
        const r3 = await withPageCache(
          new Request(url),
          () => Promise.resolve(html('after garbage')),
          {
            ...ctx,
            kv: kvNamespace,
            store: layeredStore(memoryStore(), cacheApiStore(badCache, ORIGIN)),
            waitUntil: (p) => pendingBad.push(p),
          },
        );
        await Promise.all(pendingBad);
        expect(r3.status).toBe(200);
        expect(r3.headers.get(CACHE_STATUS_HEADER)).toBe('miss');
        expect(await r3.text()).toBe('after garbage');
      }
    } finally {
      warn.mockRestore();
    }
  });

  test('KV read failure never breaks a page', async () => {
    const { ctx, cache } = fakeContext();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const brokenKv = {
        get: () => Promise.reject(new Error('kv down')),
      } as unknown as KVNamespace;
      const pending: Promise<unknown>[] = [];
      const response = await withPageCache(
        new Request(`${ORIGIN}/en/scholarships`),
        () => Promise.resolve(html('fine')),
        {
          ...ctx,
          kv: brokenKv,
          store: layeredStore(memoryStore(), cacheApiStore(cache, ORIGIN)),
          waitUntil: (p) => pending.push(p),
        },
      );
      await Promise.all(pending);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('fine');
    } finally {
      warn.mockRestore();
    }
  });

  test('every cached kind, version change and new day make zero KV puts', async () => {
    const { ctx, kv, kvPuts, settle, setDay } = fakeContext();
    const routes: [string, string][] = [
      ['/tk', 'text/html; charset=utf-8'],
      ['/en/search?level=bachelor', 'text/html; charset=utf-8'],
      ['/en/programs/demo-u1-medicine', 'text/html; charset=utf-8'],
      ['/en/scholarships', 'text/html; charset=utf-8'],
      ['/en/check?q=oxford', 'text/html; charset=utf-8'],
      ['/en/tests/ielts', 'text/html; charset=utf-8'],
      ['/en/discussions/tests', 'text/html; charset=utf-8'],
      ['/en/discussions/tests/12', 'text/html; charset=utf-8'],
      ['/sitemap.xml', 'application/xml; charset=utf-8'],
      ['/llms.txt', 'text/markdown; charset=utf-8'],
      ['/en/universities/demo-university-1.md', 'text/markdown; charset=utf-8'],
      ['/api/search/count?kind=programs&lang=en', 'application/json; charset=utf-8'],
    ];

    const renderAll = async (expectedStatus: 'miss' | 'hit') => {
      for (const [path, contentType] of routes) {
        const res = await withPageCache(
          new Request(`${ORIGIN}${path}`),
          () => Promise.resolve(new Response('ok', { headers: { 'Content-Type': contentType } })),
          ctx,
        );
        expect(res.headers.get(CACHE_STATUS_HEADER), path).toBe(expectedStatus);
      }
      await settle();
    };

    await renderAll('miss');
    await renderAll('hit');

    // Version change
    kv.set(DATA_VERSION_KEY, '2');
    resetDataVersionMemo();
    await renderAll('miss');

    // New day
    setDay('2026-12-25');
    await renderAll('miss');

    expect(kvPuts()).toBe(0);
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

  test('is 0 until set, and memo lasts 30 s (29 s old, 31 s new)', async () => {
    const { kvNamespace } = fakeContext();
    expect(await getDataVersion(kvNamespace, 1_000)).toBe(0);
    await kvNamespace.put(DATA_VERSION_KEY, '7');
    expect(await getDataVersion(kvNamespace, 1_000 + 29_000)).toBe(0);
    expect(await getDataVersion(kvNamespace, 1_000 + 31_000)).toBe(7);
  });

  test('a garbage value counts as 0', async () => {
    const { kvNamespace } = fakeContext();
    await kvNamespace.put(DATA_VERSION_KEY, 'abc');
    expect(await getDataVersion(kvNamespace, 0)).toBe(0);
  });

  test('a failed read keeps the last known version for another 30 s', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      let fail = false;
      let stored = '5';
      let reads = 0;
      const kv = {
        get: () => {
          reads += 1;
          if (fail) return Promise.reject(new Error('kv down'));
          return Promise.resolve(stored);
        },
      } as unknown as Pick<KVNamespace, 'get'>;

      expect(await getDataVersion(kv, 1_000)).toBe(5);
      expect(reads).toBe(1);

      fail = true;
      expect(await getDataVersion(kv, 1_000 + 31_000)).toBe(5);
      expect(reads).toBe(2);
      expect(warn).toHaveBeenCalledTimes(1);

      // Still memoised for another 30 s without hitting KV again.
      expect(await getDataVersion(kv, 1_000 + 31_000 + 20_000)).toBe(5);
      expect(reads).toBe(2);

      // Recovers once the 30 s extension expires and KV is back.
      fail = false;
      stored = '9';
      expect(await getDataVersion(kv, 1_000 + 31_000 + 31_000)).toBe(9);
      expect(reads).toBe(3);
    } finally {
      warn.mockRestore();
    }
  });

  test('a failed first read rejects', async () => {
    const kv = {
      get: () => Promise.reject(new Error('kv unavailable')),
    } as unknown as Pick<KVNamespace, 'get'>;
    await expect(getDataVersion(kv, 1_000)).rejects.toThrow('kv unavailable');
  });

  test('two bumps against stale KV differ and invalidate a page rendered between them', async () => {
    const { ctx, otherIsolate, settle } = fakeContext();
    let lastPut: string | null = null;
    let stale = true;
    const kv = {
      get: () => Promise.resolve(stale ? '5' : lastPut),
      put: (_key: string, value: string) => {
        lastPut = value;
        return Promise.resolve();
      },
    } as unknown as KVNamespace;

    let renders = 0;
    const render = () => Promise.resolve(html(`render ${++renders}`));
    const url = `${ORIGIN}/tk`;

    const t1 = Date.now();
    const v1 = await bumpDataVersion(kv, t1);

    // Page rendered between the two saves and stored in the shared Cache API.
    const between = await withPageCache(new Request(url), render, { ...ctx, kv });
    await settle();
    expect(between.headers.get(CACHE_STATUS_HEADER)).toBe('miss');
    expect(await between.text()).toBe('render 1');

    // Second save while KV reads still return the stale '5'.
    const v2 = await bumpDataVersion(kv, t1 + 10);
    expect(v2).not.toBe(v1);

    // Another isolate shares the Cache API and re-reads KV once the second put is visible.
    stale = false;
    resetDataVersionMemo();
    const after = await withPageCache(new Request(url), render, { ...otherIsolate(), kv });
    expect(after.headers.get(CACHE_STATUS_HEADER)).toBe('miss');
    expect(await after.text()).toBe('render 2');
    expect(renders).toBe(2);
  });

  test('two bumps with the same now (or a clock moving back) in one isolate differ', async () => {
    const { kv, kvNamespace } = fakeContext();
    const t0 = 1_700_000_000_000;
    const first = await bumpDataVersion(kvNamespace, t0);
    const second = await bumpDataVersion(kvNamespace, t0);
    const third = await bumpDataVersion(kvNamespace, t0 - 500);

    expect(first).toBe(t0);
    expect(second).toBe(t0 + 1);
    expect(third).toBe(t0 + 2);
    expect(kv.get(DATA_VERSION_KEY)).toBe(String(third));
  });

  test('bumpDataVersion succeeds when KV reads fail and makes zero KV gets', async () => {
    const written = new Map<string, string>();
    const get = vi.fn(() => Promise.reject(new Error('read failed')));
    const kv = {
      get,
      put: (key: string, value: string) => {
        written.set(key, value);
        return Promise.resolve();
      },
    } as unknown as KVNamespace;

    const next = await bumpDataVersion(kv, 1_700_000_000_000);
    expect(next).toBe(1_700_000_000_000);
    expect(written.get(DATA_VERSION_KEY)).toBe('1700000000000');
    expect(get).not.toHaveBeenCalled();
  });

  test('bumpDataVersion rejects on put failure and keeps the memo', async () => {
    const { kvNamespace } = fakeContext();
    await kvNamespace.put(DATA_VERSION_KEY, '4');
    const t0 = 1_700_000_000_000;
    expect(await getDataVersion(kvNamespace, t0)).toBe(4);

    const failPut = {
      put: () => Promise.reject(new Error('put failed')),
    } as unknown as Pick<KVNamespace, 'put'>;
    await expect(bumpDataVersion(failPut, t0 + 1_000)).rejects.toThrow('put failed');
    expect(await getDataVersion(kvNamespace, t0 + 2_000)).toBe(4);
  });

  test('after a bump, the new version is used at once with no KV read', async () => {
    const { kvNamespace, kvGets } = fakeContext();
    const t0 = 1_700_000_000_000;
    expect(await getDataVersion(kvNamespace, t0)).toBe(0);
    const getsBeforeBump = kvGets();

    const next = await bumpDataVersion(kvNamespace, t0 + 1_000);
    expect(next).toBe(t0 + 1_000);
    expect(kvGets()).toBe(getsBeforeBump);

    // Served straight from the updated memo with no extra KV read.
    expect(await getDataVersion(kvNamespace, t0 + 2_000)).toBe(next);
    expect(kvGets()).toBe(getsBeforeBump);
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
