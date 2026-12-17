# Telegram bot (@myclavisbot) — design

Date: 2026-12-18 · Status: approved by Eziz ("implement all") · Branch: `telegram-bot`

## Why

Until now the bot only sent deadline reminders. Anyone who opened its chat got silence. The bot
should (a) bring new students in where Turkmen families already decide things (Telegram chats),
and (b) bring current users back (reminders that can be acted on, replies, changes).

## Goals

1. **Basics:** `/start` (welcome + Open Clavis button), `/help`, `/language`, `/privacy`,
   `/deadlines`, `/settings`; menu button opens the Mini App; commands, description and short
   description in tk (default), ru and en.
2. **Inline search:** `@myclavisbot <words>` in any chat lists universities and programs
   (name, city · country, Ministry status, tuition or "not confirmed", Last checked) with an
   Open in Clavis button.
3. **Deep links:** `t.me/myclavisbot?startapp=<param>` opens the Mini App on a record;
   `t.me/myclavisbot?start=<param>` opens the chat, and `/start <param>` answers with a button
   to the same page. Params: `u-<id>` university, `p-<id>` program, `s-<id>` scholarship,
   `t-<id>` discussion thread, `tr-<id>` tracker item, plus `tracker`, `match`.
4. **Reminder buttons:** Telegram reminders get **Done ✓** (stage → submitted),
   **Remind me in 3 days** and **Open in tracker**.
5. **Reply alerts (opt-in):** "Someone answered your question" and "Your answer helped".
6. **Watch alerts (opt-in):** once a day, a digest of changes to records the student saved or
   tracks: Ministry status, deadline, tuition, coverage, open to Turkmen, unpublished.
7. **Admin alerts:** a new report, mistake report or badge request pings admins who have
   Telegram linked.
8. **Setup script:** `pnpm bot:setup` sets the webhook, commands, descriptions and menu button
   (`--dry-run` prints them). Run against the real bot only with Eziz's go-ahead.

## Non-goals / anti-goals

- No AI chat in the bot (owner decision: AI is one-tap only).
- No messages beyond: reminders, the two opt-in alert kinds, admin alerts, and answers to
  what the student sends. No broadcasts, no marketing.
- No advice on reporting study years; unknown facts stay "not confirmed".
- No names, usernames or photos stored from Telegram; only the Telegram id already in `account`.

## Approaches considered

- **Webhook on the existing Worker (chosen).** One route, `/api/telegram/webhook`, checked
  with Telegram's `secret_token` header. No extra service, no polling.
- Long polling from a cron: up to a minute of lag, wasted runs. Rejected.
- A separate bot Worker: duplicate bindings and code. Rejected.
- Watch alerts with a new "watch" button: more UI and a new table. Rejected in favour of
  reusing Saved and Tracked items plus the admin `audit_log` diffs.

## Decisions (builder's calls)

- **Who is talking:** Telegram `from.id` ↔ `account(provider_id='telegram').account_id`.
  Not linked → the bot answers with an Open Clavis button (the Mini App signs them in).
- **Bot language:** profile language when linked, else Telegram `language_code` (tk/ru/en),
  else tk.
- **Opt-in storage:** `profiles.notify_replies`, `profiles.notify_changes` (default off);
  toggled in Profile (when Telegram is linked) and in the bot's `/settings`.
- **Snooze:** table `reminder_snoozes(tracker_item_id, remind_on)`; the daily reminder run
  also sends snoozed items whose day has come, then deletes the snooze.
- **Watch digest:** runs with the 04:00 UTC reminder cron; reads `audit_log` `update` rows
  newer than `settings.bot_watch_since`; one message per student.
- **Admin alerts:** sent right away (`waitUntil`) to every `role='admin'` user with Telegram.
- **Commands only in private chats;** inline search works anywhere.
- **Security:** constant-time secret check, Zod on every update, callback data re-checked
  against the owner of the tracker item, webhook never cached.

## Left to Eziz (manual, one time)

- BotFather: `/setinline` (placeholder text), `/setdomain` for the Login Widget, Main Mini App
  URL `https://<site>/tg` (needed for `startapp` links), bot picture.
- Wrangler secret `TELEGRAM_WEBHOOK_SECRET`, then `pnpm bot:setup`.
