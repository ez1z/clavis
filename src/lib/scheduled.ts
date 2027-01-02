/**
 * Work the Worker's crons do (wrangler.jsonc `triggers.crons`), in UTC;
 * Ashgabat is UTC+5 with no daylight saving.
 *
 * - 04:00 (09:00 Ashgabat): deadline reminders and test registration reminders, by the
 *   Telegram bot (or email, when set up), then the Telegram digest of changes to saved and
 *   tracked records (lib/bot/alerts.ts).
 * - 04:30 (09:30 Ashgabat): official exchange rates from the Central Bank of Turkmenistan.
 * - 23:00 (04:00 Ashgabat, the quietest hour): old AI answers and counts and expired
 *   Telegram sign-in records cleared, then the D1 backup to R2, when R2 is set up.
 */
import { cleanupUsedSignIns } from './auth/replay.ts';
import { emailEnabled, getMailer, getTelegramSender, siteUrl } from './auth/server.ts';
import { cleanupAi } from './ai/store.ts';
import { runWatchDigest } from './bot/alerts.ts';
import { BACKUP_CRON, runBackup } from './backup.ts';
import { createDb } from './db/client.ts';
import { RATES_CRON, updateOfficialRates } from './official-rates.ts';
import { runReminders } from './reminders.ts';
import { runTestReminders } from './test-reminders.ts';
import { today } from './server.ts';

export const REMINDER_CRON = '0 4 * * *';

export async function runScheduled(cron: string, env: Env): Promise<void> {
  if (cron === REMINDER_CRON) {
    const deps = {
      db: createDb(env.DB),
      // No sender: email reminders wait (unsent, unlogged) until email is set up.
      mailer: emailEnabled() ? getMailer() : null,
      telegram: getTelegramSender(),
      siteUrl: siteUrl(),
      today: today(),
    };
    const run = await runReminders(deps);
    console.info(
      `[clavis reminders] sent ${run.sent}, failed ${run.failed}, skipped ${run.skipped}`,
    );
    // A failed test run must not hide the deadline run's result, and the other way round.
    try {
      const tests = await runTestReminders(deps);
      console.info(
        `[clavis test reminders] sent ${tests.sent}, failed ${tests.failed}, skipped ${tests.skipped}`,
      );
    } catch (error) {
      console.error('[clavis test reminders] run failed', error);
    }
    if (deps.telegram) {
      const digest = await runWatchDigest({
        db: deps.db,
        telegram: deps.telegram,
        siteUrl: deps.siteUrl,
      });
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
    if (run.unrefreshed) {
      console.warn('[clavis rates] saved, but public pages were not refreshed');
    }
  }
  if (cron === BACKUP_CRON) {
    // A failed cleanup must not skip the other cleanup or the backup.
    try {
      const cleared = await cleanupAi(createDb(env.DB), today());
      console.info(
        `[clavis ai] removed ${cleared.answers} old answers, ${cleared.usage} old counts`,
      );
    } catch (error) {
      console.warn('[clavis ai] cleanup failed', error);
    }
    try {
      const removed = await cleanupUsedSignIns(createDb(env.DB));
      console.info(`[clavis auth] removed ${removed} expired used sign-ins`);
    } catch (error) {
      console.warn('[clavis auth] used sign-in cleanup failed', error);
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
