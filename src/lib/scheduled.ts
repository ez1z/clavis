/**
 * Work the Worker's crons do (wrangler.jsonc `triggers.crons`), in UTC;
 * Ashgabat is UTC+5 with no daylight saving.
 *
 * - 04:00 (09:00 Ashgabat): deadline reminders, by the Telegram bot (or email, when set up),
 *   then the Telegram digest of changes to saved and tracked records (lib/bot/alerts.ts).
 * - 04:30 (09:30 Ashgabat): official exchange rates from the Central Bank of Turkmenistan.
 * - 23:00 (04:00 Ashgabat, the quietest hour): old AI answers and counts cleared, then the
 *   D1 backup to R2, when R2 is set up.
 */
import { emailEnabled, getMailer, getTelegramSender, siteUrl } from './auth/server.ts';
import { cleanupAi } from './ai/store.ts';
import { runWatchDigest } from './bot/alerts.ts';
import { BACKUP_CRON, runBackup } from './backup.ts';
import { createDb } from './db/client.ts';
import { RATES_CRON, updateOfficialRates } from './official-rates.ts';
import { runReminders } from './reminders.ts';
import { today } from './server.ts';

export const REMINDER_CRON = '0 4 * * *';

export async function runScheduled(cron: string, env: Env): Promise<void> {
  if (cron === REMINDER_CRON) {
    const run = await runReminders({
      db: createDb(env.DB),
      // No sender: email reminders wait (unsent, unlogged) until email is set up.
      mailer: emailEnabled() ? getMailer() : null,
      telegram: getTelegramSender(),
      siteUrl: siteUrl(),
      today: today(),
    });
    console.info(
      `[clavis reminders] sent ${run.sent}, failed ${run.failed}, skipped ${run.skipped}`,
    );
    const telegram = getTelegramSender();
    if (telegram) {
      const digest = await runWatchDigest({ db: createDb(env.DB), telegram, siteUrl: siteUrl() });
      console.info(`[clavis changes] sent ${digest.sent}, failed ${digest.failed}`);
    }
  }
  if (cron === RATES_CRON) {
    const run = await updateOfficialRates(createDb(env.DB), env.KV, today());
    const kept = run.kept.map((k) => `${k.code} (${k.reason})`).join(', ') || 'none';
    const line = run.ok
      ? `[clavis rates] ${run.date}: updated ${run.updated.join(', ') || 'none'}; kept ${kept}`
      : `[clavis rates] not updated: ${run.error}`;
    (run.ok ? console.info : console.warn)(line);
  }
  if (cron === BACKUP_CRON) {
    // A failed cleanup must not skip the backup.
    try {
      const cleared = await cleanupAi(createDb(env.DB), today());
      console.info(
        `[clavis ai] removed ${cleared.answers} old answers, ${cleared.usage} old counts`,
      );
    } catch (error) {
      console.warn('[clavis ai] cleanup failed', error);
    }
    // No R2 bucket in production for now (server.ts filesBucket): D1 Time Travel only.
    const files = (env as { FILES?: R2Bucket }).FILES;
    if (!files) {
      console.info('[clavis backup] skipped: file storage (R2) is off');
      return;
    }
    const backup = await runBackup(env.DB, files, today());
    console.info(
      `[clavis backup] wrote ${backup.key} (${backup.bytes} bytes), removed ${backup.deleted.length} old`,
    );
  }
}
