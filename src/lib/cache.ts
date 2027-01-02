/**
 * Page cache (SPEC.md "Caching"). Public server pages are kept in a page store
 * under a key made of route, language and canonical query string; each copy
 * remembers the `data_version` number in KV, the build and the day it was made.
 * Every admin save bumps `data_version` (M7), so all cached pages refresh on
 * their next view with no purging. Account, share, admin, Compare and form pages
 * are never cached.
 *
 * The store is this isolate's memory first, then KV. (The Workers Cache API is not
 * used: it does nothing on a workers.dev address, where the site ran until 2027.)
 * When a page fails to render (a 5xx, for example when D1 has no reads left), the
 * last good copy is served instead, marked `stale`.
 */
import { isLang, splitLangPath } from '../i18n/config.ts';
import { parseCheckQuery, serializeCheckQuery } from './check-query.ts';
import { todayIn } from './dates.ts';
import {
  parseProgramFilters,
  parseScholarshipFilters,
  parseUniversityFilters,
  serializeProgramFilters,
  serializeScholarshipFilters,
  serializeUniversityFilters,
} from './search/filters.ts';

export const DATA_VERSION_KEY = 'data_version';

/**
 * How long a cached copy may be served, in seconds, per page kind. Admin saves
 * refresh every page at once (data_version) and a new day refreshes them too, so
 * these only bound how late a change made outside the admin (the data job) shows.
 * They are long enough to keep KV writes (1,000 a day on the free plan) low.
 */
export const TTL = {
  home: 1800,
  search: 1800,
  detail: 3600,
  discussions: 60,
} as const;

export interface CachePolicy {
  ttl: number;
  /** The query string the page actually reads, in a fixed order; part of the key. */
  query: string;
  /** Kept in this isolate's memory only, never written to KV (cheap pages that change often). */
  memoryOnly?: boolean;
  /**
   * Shared only between signed-out visitors. A signed-in request is rendered
   * fresh and kept private: a thread shows that viewer's own buttons (Helped me
   * for the asker, their votes and reports), and a student who just posted
   * should see the question on its board at once.
   */
  anonymousOnly?: boolean;
}

export type SearchTab = 'programs' | 'universities';

export function searchTab(params: URLSearchParams): SearchTab {
  return params.get('tab') === 'universities' ? 'universities' : 'programs';
}

/** The canonical query of the search page: the tab plus that tab's filters. */
export function canonicalSearchQuery(params: URLSearchParams): string {
  const tab = searchTab(params);
  const filters =
    tab === 'universities'
      ? serializeUniversityFilters(parseUniversityFilters(params))
      : serializeProgramFilters(parseProgramFilters(params));
  const out = new URLSearchParams();
  if (tab === 'universities') out.set('tab', tab);
  for (const [key, value] of filters) out.append(key, value);
  return out.toString();
}

export const UNIVERSITY_TABS = [
  'programs',
  'overview',
  'costs',
  'requirements',
  'scholarships',
  'discussion',
] as const;
export type UniversityTab = (typeof UNIVERSITY_TABS)[number];

export function universityTab(params: URLSearchParams): UniversityTab {
  const tab = params.get('tab');
  return (UNIVERSITY_TABS as readonly string[]).includes(tab ?? '')
    ? (tab as UniversityTab)
    : 'programs';
}

const SLUG = '[a-z0-9]+(?:-[a-z0-9]+)*';
const DETAIL = new RegExp(`^/(universities|programs|colleges|scholarships)/${SLUG}$`);
/** A record's Markdown view (lib/markdown.ts): every tab in one, so no query. */
const MARKDOWN = new RegExp(`^/(universities|programs|scholarships)/${SLUG}\\.md$`);
const TEST_PAGE = /^\/tests(?:\/[a-z]+)?$/;
const BOARD = new RegExp(`^/discussions/(${SLUG})$`);
const THREAD = new RegExp(`^/discussions/${SLUG}/[1-9][0-9]{0,9}$`);

/** Boards and threads: a minute, signed-out visitors only, memory only. */
const DISCUSSION = { ttl: TTL.discussions, anonymousOnly: true, memoryOnly: true } as const;

/** `?page=N` of a list, kept only when it is a real page number above 1. */
function pageQuery(params: URLSearchParams): string {
  const page = params.get('page') ?? '';
  return /^[2-9]$|^[1-9][0-9]{1,2}$/.test(page) ? `page=${page}` : '';
}

/**
 * Whether and how a GET request may be served from the cache. Null means never
 * cache: unknown routes, account, share, admin, Compare and Report pages.
 */
export function cachePolicy(url: URL): CachePolicy | null {
  if (url.pathname === COUNT_PATH) return countPolicy(url.searchParams);
  if (url.pathname === SITEMAP_PATH || url.pathname === LLMS_PATH) {
    return { ttl: TTL.detail, query: '' };
  }
  const { lang, rest } = splitLangPath(url.pathname);
  if (lang === null) return null;
  const params = url.searchParams;

  if (rest === '') return { ttl: TTL.home, query: '' };
  if (rest === '/search') return { ttl: TTL.search, query: canonicalSearchQuery(params) };
  if (rest === '/scholarships') {
    return {
      ttl: TTL.search,
      query: serializeScholarshipFilters(parseScholarshipFilters(params)).toString(),
    };
  }
  // Discussions: a student who just posted sees it at once; visitors share a copy.
  if (rest === '/discussions') return { ...DISCUSSION, query: '' };
  if (THREAD.test(rest)) return { ...DISCUSSION, query: '' };
  const board = BOARD.exec(rest);
  if (board && board[1] !== 'ask') {
    return { ...DISCUSSION, query: pageQuery(params) };
  }
  // Check a university: the Ministry list changes only when a new copy is loaded.
  if (rest === '/check') {
    return { ttl: TTL.search, query: serializeCheckQuery(parseCheckQuery(params)) };
  }
  // Where to take a test: sittings move with the date, so a detail page's time.
  if (TEST_PAGE.test(rest)) return { ttl: TTL.detail, query: '' };
  // Read mostly by crawlers, often once each: memory only, so a crawl can't use up
  // the day's KV writes (1,000 on the free plan) that the HTML pages need.
  if (MARKDOWN.test(rest)) return { ttl: TTL.detail, query: '', memoryOnly: true };
  const detail = DETAIL.exec(rest);
  if (detail) {
    const tab = detail[1] === 'universities' ? universityTab(params) : 'programs';
    if (tab === 'discussion') {
      return { ...DISCUSSION, query: 'tab=discussion' };
    }
    return { ttl: TTL.detail, query: tab === 'programs' ? '' : `tab=${tab}` };
  }
  return null;
}

/** pages/sitemap.xml.ts: lists published records, so it follows data_version. */
export const SITEMAP_PATH = '/sitemap.xml';

/** pages/llms.txt.ts: the guide for AI assistants; lists published records too. */
export const LLMS_PATH = '/llms.txt';

/** Live result count for the filter sheet (pages/api/search/count.ts). */
export const COUNT_PATH = '/api/search/count';
export const COUNT_KINDS = ['programs', 'universities', 'scholarships'] as const;
export type CountKind = (typeof COUNT_KINDS)[number];

export function countKind(params: URLSearchParams): CountKind | null {
  const kind = params.get('kind');
  return (COUNT_KINDS as readonly string[]).includes(kind ?? '') ? (kind as CountKind) : null;
}

function countPolicy(params: URLSearchParams): CachePolicy | null {
  const kind = countKind(params);
  const lang = params.get('lang');
  if (!kind || !isLang(lang)) return null;
  const filters =
    kind === 'scholarships'
      ? serializeScholarshipFilters({ ...parseScholarshipFilters(params), page: 1 })
      : kind === 'universities'
        ? serializeUniversityFilters({ ...parseUniversityFilters(params), page: 1 })
        : serializeProgramFilters({ ...parseProgramFilters(params), sort: 'relevance', page: 1 });
  const query = new URLSearchParams({ kind, lang });
  for (const [k, v] of filters) query.append(k, v);
  return { ttl: TTL.search, query: query.toString() };
}

/** This build's id (astro.config.mjs); 'dev' outside a build. */
export const BUILD_ID: string = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';

/** KV keys are at most 512 bytes; longer page keys are hashed. */
const MAX_KEY_LENGTH = 400;

/**
 * Store key: the path and canonical query. The data version, build and day are
 * kept with the copy instead, so an older copy can still stand in when a page fails.
 */
export async function cacheKey(url: URL, policy: CachePolicy): Promise<string> {
  const key = `page:${url.pathname}${policy.query ? `?${policy.query}` : ''}`;
  if (key.length <= MAX_KEY_LENGTH) return key;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `page:#${hex}`;
}

// ---------------------------------------------------------------------------
// data_version
// ---------------------------------------------------------------------------

/** Each isolate re-reads data_version at most this often, so admin edits show within seconds. */
const VERSION_MEMO_MS = 5_000;
let memo: { value: number; at: number } | null = null;

export async function getDataVersion(kv: KVNamespace, now = Date.now()): Promise<number> {
  if (memo && now - memo.at < VERSION_MEMO_MS) return memo.value;
  const raw = await kv.get(DATA_VERSION_KEY);
  const value = raw !== null && /^\d+$/.test(raw) ? Number(raw) : 0;
  memo = { value, at: now };
  return value;
}

/** Called after every admin save (M7) and by the seed: all cached pages go stale. */
export async function bumpDataVersion(kv: KVNamespace): Promise<number> {
  const next = (await getDataVersion(kv, Number.POSITIVE_INFINITY)) + 1;
  await kv.put(DATA_VERSION_KEY, String(next));
  memo = null;
  return next;
}

/** For tests. */
export function resetDataVersionMemo(): void {
  memo = null;
}

// ---------------------------------------------------------------------------
// Serving through the cache
// ---------------------------------------------------------------------------

/** What browsers get: always ask again, so a new data_version shows on the next load. */
export const BROWSER_CACHE_CONTROL = 'no-cache';
export const CACHE_STATUS_HEADER = 'X-Clavis-Cache';

/** A cached page: its body and the facts that say whether it is still fresh. */
export interface StoredPage {
  body: string;
  /** The response's own headers (Content-Type, Astro's CSP and so on), less per-response ones. */
  headers: [string, string][];
  version: number;
  build: string;
  /** The day (Asia/Ashgabat) it was rendered: "days left" and open deadlines change daily. */
  day: string;
  /** Epoch ms. */
  storedAt: number;
}

/** Where pages are kept. Both methods may fail; callers treat a failure as a miss. */
export interface PageStore {
  get(key: string): Promise<StoredPage | null>;
  put(key: string, page: StoredPage, options: { memoryOnly: boolean }): Promise<void>;
}

export interface CacheContext {
  store: PageStore;
  kv: KVNamespace;
  waitUntil: (promise: Promise<unknown>) => void;
  /** For tests. */
  now?: () => number;
  today?: () => string;
}

/** Old copies stay in KV this long, to stand in when a page fails to render. */
export const STALE_KEEP_SECONDS = 3 * 24 * 3600;

/** A small least-recently-used page store in this isolate's memory. */
export function memoryStore(maxEntries = 300, maxBytes = 16 * 1024 * 1024): PageStore {
  const pages = new Map<string, StoredPage>();
  let bytes = 0;
  const drop = (key: string) => {
    const page = pages.get(key);
    if (!page) return;
    pages.delete(key);
    bytes -= page.body.length;
  };
  return {
    get(key) {
      const page = pages.get(key);
      if (!page) return Promise.resolve(null);
      // Most recently used last.
      pages.delete(key);
      pages.set(key, page);
      return Promise.resolve(page);
    },
    put(key, page) {
      drop(key);
      if (page.body.length > maxBytes / 4) return Promise.resolve();
      pages.set(key, page);
      bytes += page.body.length;
      for (const oldest of pages.keys()) {
        if (pages.size <= maxEntries && bytes <= maxBytes) break;
        drop(oldest);
      }
      return Promise.resolve();
    },
  };
}

/** Metadata is capped at 1 KB, and Astro's CSP header alone can pass that, so headers go in the value. */
interface KvPageMeta {
  v: number;
  b: string;
  d: string;
  t: number;
}

/** Pages in KV: headers and body as the JSON value; freshness facts in its metadata. */
export function kvStore(kv: KVNamespace): PageStore {
  return {
    async get(key) {
      const { value, metadata } = await kv.getWithMetadata<KvPageMeta>(key, 'text');
      if (value === null || !metadata) return null;
      const { h, b } = JSON.parse(value) as { h: [string, string][]; b: string };
      return {
        body: b,
        headers: h,
        version: metadata.v,
        build: metadata.b,
        day: metadata.d,
        storedAt: metadata.t,
      };
    },
    async put(key, page, { memoryOnly }) {
      if (memoryOnly) return;
      const metadata: KvPageMeta = {
        v: page.version,
        b: page.build,
        d: page.day,
        t: page.storedAt,
      };
      const value = JSON.stringify({ h: page.headers, b: page.body });
      await kv.put(key, value, { metadata, expirationTtl: STALE_KEEP_SECONDS });
    },
  };
}

/** Memory first, then the next store; a hit further down is kept in memory too. */
export function layeredStore(memory: PageStore, next: PageStore): PageStore {
  return {
    async get(key) {
      const local = await memory.get(key);
      if (local) return local;
      const page = await next.get(key);
      if (page) await memory.put(key, page, { memoryOnly: true });
      return page;
    },
    async put(key, page, options) {
      await memory.put(key, page, options);
      await next.put(key, page, options);
    },
  };
}

/** One memory store per isolate, shared by every request it serves. */
let isolateMemory: PageStore | null = null;
export function isolateStore(kv: KVNamespace): PageStore {
  isolateMemory ??= memoryStore();
  return layeredStore(isolateMemory, kvStore(kv));
}

function isFresh(page: StoredPage, policy: CachePolicy, now: number, version: number, day: string) {
  return (
    page.version === version &&
    page.build === BUILD_ID &&
    page.day === day &&
    now - page.storedAt >= 0 &&
    now - page.storedAt < policy.ttl * 1000
  );
}

async function safely<T>(work: () => Promise<T>, fallback: T, what: string): Promise<T> {
  try {
    return await work();
  } catch (error) {
    console.warn(`page cache: ${what} failed`, error);
    return fallback;
  }
}

/**
 * Serves `request` from the cache when it can, else renders it and stores a
 * copy. Only plain 200 HTML, JSON, XML and Markdown responses without cookies are stored.
 * When the render fails (it throws or answers 5xx), a stored copy of any age is
 * served instead, so the site stays readable while D1 is out of reads.
 */
export async function withPageCache(
  request: Request,
  render: () => Promise<Response>,
  ctx: CacheContext | null,
): Promise<Response> {
  const url = new URL(request.url);
  const policy = request.method === 'GET' ? cachePolicy(url) : null;
  if (policy?.anonymousOnly && hasSessionCookie(request)) {
    const response = await render();
    return markPrivate(response);
  }
  if (!policy || !ctx) {
    const response = await render();
    return policy ? markBypass(response) : response;
  }

  const now = (ctx.now ?? Date.now)();
  const day = (ctx.today ?? todayIn)();
  const key = await cacheKey(url, policy);
  const version = await safely(() => getDataVersion(ctx.kv), -1, 'reading data_version');
  const stored = await safely(() => ctx.store.get(key), null, 'reading a page');
  if (stored && isFresh(stored, policy, now, version, day)) return fromStore(stored, 'hit');

  let response: Response;
  try {
    response = await render();
  } catch (error) {
    if (!stored || stored.build !== BUILD_ID) throw error;
    console.error('page render failed; serving the last good copy', url.pathname, error);
    return fromStore(stored, 'stale');
  }
  // Only a copy from this build: an older one may point at script and style files that are gone.
  if (response.status >= 500 && stored?.build === BUILD_ID) {
    console.error('page answered', response.status, '; serving the last good copy', url.pathname);
    return fromStore(stored, 'stale');
  }
  if (!isStorable(response) || version < 0) return markBypass(response);

  const body = await response.text();
  const page: StoredPage = {
    body,
    headers: keptHeaders(response.headers),
    version,
    build: BUILD_ID,
    day,
    storedAt: now,
  };
  ctx.waitUntil(
    safely(
      () => ctx.store.put(key, page, { memoryOnly: policy.memoryOnly === true }),
      undefined,
      'storing a page',
    ),
  );
  return forBrowser(new Response(body, response), 'miss');
}

/** Set again for each response, so never stored with a copy. */
const PER_RESPONSE_HEADERS = new Set([
  'cache-control',
  'content-length',
  'date',
  'set-cookie',
  CACHE_STATUS_HEADER.toLowerCase(),
]);

function keptHeaders(headers: Headers): [string, string][] {
  return [...headers].filter(([name]) => !PER_RESPONSE_HEADERS.has(name.toLowerCase()));
}

function fromStore(page: StoredPage, status: 'hit' | 'stale'): Response {
  return forBrowser(new Response(page.body, { status: 200, headers: page.headers }), status);
}

function isStorable(response: Response): boolean {
  const type = response.headers.get('Content-Type') ?? '';
  return (
    response.status === 200 &&
    !response.headers.has('Set-Cookie') &&
    (type.startsWith('text/html') ||
      type.startsWith('application/json') ||
      type.startsWith('application/xml') ||
      type.startsWith('text/markdown'))
  );
}

function forBrowser(response: Response, status: 'hit' | 'miss' | 'stale'): Response {
  const out = new Response(response.body, response);
  out.headers.set('Cache-Control', BROWSER_CACHE_CONTROL);
  out.headers.set(CACHE_STATUS_HEADER, status);
  return out;
}

/** Better Auth's session cookie (`clavis.session_token`, `__Secure-` on https). */
export function hasSessionCookie(request: Request): boolean {
  return /(?:^|;\s*)(?:__Secure-)?clavis\.session_token=/.test(request.headers.get('Cookie') ?? '');
}

function markPrivate(response: Response): Response {
  const out = new Response(response.body, response);
  out.headers.set(CACHE_STATUS_HEADER, 'bypass');
  out.headers.set('Cache-Control', 'private, no-store');
  return out;
}

function markBypass(response: Response): Response {
  const out = new Response(response.body, response);
  out.headers.set(CACHE_STATUS_HEADER, 'bypass');
  if (!out.headers.has('Cache-Control')) out.headers.set('Cache-Control', BROWSER_CACHE_CONTROL);
  return out;
}

// ---------------------------------------------------------------------------
// A Cache API stand-in for data (match candidates)
// ---------------------------------------------------------------------------

interface MemoryEntry {
  body: string;
  headers: [string, string][];
  expires: number;
}

/**
 * Just `match` and `put` of the Workers Cache API, kept in this isolate's memory
 * (the real Cache API does nothing on a workers.dev address). A copy is kept for
 * its `Cache-Control: max-age`, at most `maxEntries` copies, oldest dropped first.
 */
export function memoryResponseCache(maxEntries = 100, now: () => number = Date.now): Cache {
  const entries = new Map<string, MemoryEntry>();
  const keyOf = (request: RequestInfo | URL) =>
    typeof request === 'string' ? request : request instanceof URL ? request.href : request.url;
  const cache = {
    match(request: RequestInfo | URL) {
      const key = keyOf(request);
      const entry = entries.get(key);
      if (!entry) return Promise.resolve(undefined);
      if (entry.expires <= now()) {
        entries.delete(key);
        return Promise.resolve(undefined);
      }
      return Promise.resolve(new Response(entry.body, { headers: entry.headers }));
    },
    async put(request: RequestInfo | URL, response: Response) {
      const maxAge = /max-age=(\d+)/.exec(response.headers.get('Cache-Control') ?? '');
      if (!maxAge) return;
      const key = keyOf(request);
      entries.delete(key);
      entries.set(key, {
        body: await response.text(),
        headers: [...response.headers],
        expires: now() + Number(maxAge[1]) * 1000,
      });
      for (const oldest of entries.keys()) {
        if (entries.size <= maxEntries) break;
        entries.delete(oldest);
      }
    },
  };
  return cache as unknown as Cache;
}

let isolateResponses: Cache | null = null;
/** One memory cache per isolate for data the pages share. */
export function isolateResponseCache(): Cache {
  isolateResponses ??= memoryResponseCache();
  return isolateResponses;
}
