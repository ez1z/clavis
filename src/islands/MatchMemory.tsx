/**
 * Find my match, with JavaScript: keeps the answers on this device (and in
 * the profile, from the results page, when signed in). On the start screen,
 * answers kept here bring "See my matches" back even after the browser
 * closed (the flow's cookie only lasts the session). Answers another account
 * left on this device are never offered (account-client.ts).
 */
import { useEffect, useState } from 'react';
import type { Draft } from '../lib/match/draft';
import {
  answersFor,
  fetchMe,
  readAnswers,
  readOwner,
  saveToProfile,
  writeAnswers,
} from './account-client';

interface Props {
  lang: string;
  /** The answers this page shows (null on a start screen without any). */
  draft: Draft | null;
  /**
   * Whose they are, from the server: '' when signed out, else the account's
   * owner tag. Never guessed in the browser, so a failed request can't leave
   * an account's answers on the device untagged.
   */
  owner?: string;
  /** Results page: also copy the answers to the profile. */
  sync?: boolean;
  /** Start screen: offer answers kept on this device. */
  restore?: {
    action: string;
    strings: { saved: string; see: string; change: string };
  } | null;
}

export default function MatchMemory({
  lang,
  draft,
  owner = '',
  sync = false,
  restore = null,
}: Props) {
  const [stored, setStored] = useState<Draft | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      if (draft) {
        writeAnswers(draft, owner);
        if (sync && owner) await saveToProfile(draft, lang);
        return;
      }
      if (!restore || !readAnswers()) return;
      // Answers tagged with an account are offered only to that account.
      const me = readOwner() ? await fetchMe(lang) : null;
      const mine = answersFor(me);
      if (live && mine) setStored(mine);
    })();
    return () => {
      live = false;
    };
  }, [draft, lang, owner, restore, sync]);

  if (!restore || !stored) return null;
  return (
    <form method="post" action={restore.action} class="match-start-actions match-restore">
      <input type="hidden" name="answers" value={JSON.stringify(stored)} />
      <p class="match-start-saved">{restore.strings.saved}</p>
      <button class="button" type="submit" name="intent" value="restore">
        {restore.strings.see}
      </button>
      <button class="button button-secondary" type="submit" name="intent" value="restore-edit">
        {restore.strings.change}
      </button>
    </form>
  );
}
