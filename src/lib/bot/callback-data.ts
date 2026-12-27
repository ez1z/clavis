/**
 * Callback data of the bot's buttons (at most 64 bytes, Telegram's limit).
 * Read back in lib/bot/handlers.ts.
 */

/** Under a reminder: Submitted ✓. */
export const doneData = (itemId: number) => `rd:${itemId}`;
/** Under a reminder: Remind me in 3 days. */
export const snoozeData = (itemId: number) => `rs:${itemId}`;
