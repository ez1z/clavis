/**
 * After every admin write: public pages show the change within about two minutes
 * (SPEC: "changes show on the site within about two minutes, with no rebuild").
 *
 * - `data_version` gets a new value, so every cached page's key changes (lib/cache.ts).
 * - Catalogue writes also rebuild the search index (names in every language).
 * - If bumping `data_version` fails (for example KV's daily write limit), the
 *   save in D1 is already committed, so we log and redirect with `?unrefreshed=1`
 *   instead of showing a 500 page.
 */
import { bumpDataVersion } from '../cache.ts';
import type { Db } from '../db/client.ts';
import { rebuildSearchIndex } from '../db/search-index.ts';

/** Replaces the query and hash of `done` with `?unrefreshed=1`. */
export function unrefreshedPath(done: string): string {
  const [path] = done.split(/[?#]/, 1);
  return `${path ?? ''}?unrefreshed=1`;
}

export async function afterAdminWrite(
  db: Db,
  kv: KVNamespace,
  { catalogue, done }: { catalogue: boolean; done: string },
): Promise<string> {
  if (catalogue) await rebuildSearchIndex(db);
  try {
    await bumpDataVersion(kv);
    return done;
  } catch (error) {
    console.error('[clavis admin] saved, but data_version was not bumped', error);
    return unrefreshedPath(done);
  }
}
