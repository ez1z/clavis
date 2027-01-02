/**
 * After-save hook (lib/admin/after-save.ts): bumping data_version after an
 * admin save, and redirecting with ?unrefreshed=1 instead of throwing when KV
 * fails (e.g. daily write limit).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { afterAdminWrite, unrefreshedPath } from '../../src/lib/admin/after-save.ts';
import { DATA_VERSION_KEY, resetDataVersionMemo } from '../../src/lib/cache.ts';
import type { Db } from '../../src/lib/db/client.ts';

const dummyDb = {} as Db;

describe('unrefreshedPath', () => {
  it('replaces query and hash with ?unrefreshed=1', () => {
    expect(unrefreshedPath('/admin/cities?saved=x#x')).toBe('/admin/cities?unrefreshed=1');
    expect(unrefreshedPath('/admin/settings?saved=1')).toBe('/admin/settings?unrefreshed=1');
    expect(unrefreshedPath('/admin/tests/42')).toBe('/admin/tests/42?unrefreshed=1');
  });
});

describe('afterAdminWrite', () => {
  beforeEach(() => {
    resetDataVersionMemo();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns done unchanged and puts the next data_version when KV works', async () => {
    const store = new Map<string, string>([[DATA_VERSION_KEY, '4']]);
    const kv = {
      get: vi.fn(async (key: string) => store.get(key) ?? null),
      put: vi.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
    } as unknown as KVNamespace;

    const next = await afterAdminWrite(dummyDb, kv, {
      catalogue: false,
      done: '/admin/cities?saved=x#x',
    });

    expect(next).toBe('/admin/cities?saved=x#x');
    const version = store.get(DATA_VERSION_KEY);
    expect(version).toMatch(/^\d+$/);
    expect(version).not.toBe('4');
  });

  it('returns ?unrefreshed=1 without throwing when kv.put rejects', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const kv = {
      get: vi.fn(async () => '4'),
      put: vi.fn(async () => {
        throw new Error('KV put limit');
      }),
    } as unknown as KVNamespace;

    const next = await afterAdminWrite(dummyDb, kv, {
      catalogue: false,
      done: '/admin/cities?saved=x#x',
    });

    expect(next).toBe('/admin/cities?unrefreshed=1');
    expect(err).toHaveBeenCalledOnce();
  });

  it('returns done unchanged even when kv.get rejects', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = new Map<string, string>();
    const kv = {
      get: vi.fn(async () => {
        throw new Error('KV get failed');
      }),
      put: vi.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
    } as unknown as KVNamespace;

    const next = await afterAdminWrite(dummyDb, kv, {
      catalogue: false,
      done: '/admin/cities?saved=x#x',
    });

    expect(next).toBe('/admin/cities?saved=x#x');
    expect(store.get(DATA_VERSION_KEY)).toMatch(/^\d+$/);
    expect(kv.get).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
  });
});
