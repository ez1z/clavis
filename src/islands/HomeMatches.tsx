/**
 * Home's "Find your match" card for a returning visitor: with finished answers
 * kept on this device, the top matches (an HTML fragment from the server,
 * which gets the answers in a POST body, never a URL) and links to all of
 * them or to change the answers. Without answers it shows nothing: the
 * server-rendered card with "Start" stays.
 */
import { useEffect, useState } from 'react';
import { firstMissingStep, type Draft } from '../lib/match/draft';
import { answersFor, fetchMe, readAnswers, readOwner } from './account-client';

interface Props {
  lang: string;
  fragmentPath: string;
  restorePath: string;
  limit: number;
  strings: { seeAll: string; change: string };
}

export default function HomeMatches({ lang, fragmentPath, restorePath, limit, strings }: Props) {
  const [matches, setMatches] = useState<{ draft: Draft; html: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      if (!readAnswers()) return;
      const draft = answersFor(readOwner() ? await fetchMe(lang) : null);
      if (!draft || firstMissingStep(draft) !== null) return;
      try {
        const response = await fetch(fragmentPath, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ answers: draft, limit }),
          signal: controller.signal,
        });
        const html = response.ok ? (await response.text()).trim() : '';
        if (html) setMatches({ draft, html });
      } catch {
        // The Start card stays.
      }
    })();
    return () => controller.abort();
  }, [fragmentPath, lang, limit]);

  if (!matches) return null;
  return (
    <div class="home-matches">
      {/* Our own server's HTML, rendered with Astro's escaping. */}
      <div dangerouslySetInnerHTML={{ __html: matches.html }} />
      <form method="post" action={restorePath} class="home-matches-actions">
        <input type="hidden" name="answers" value={JSON.stringify(matches.draft)} />
        <button class="button" type="submit" name="intent" value="restore">
          {strings.seeAll}
        </button>
        <button class="button button-quiet" type="submit" name="intent" value="restore-edit">
          {strings.change}
        </button>
      </form>
    </div>
  );
}
