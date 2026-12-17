/**
 * Public site settings read from the Worker's vars (wrangler.jsonc). Safe on
 * prerendered pages too: they render in workerd with the same vars.
 */
import { env } from 'cloudflare:workers';

const vars = env as unknown as Record<string, string | undefined>;

/** The Clavis Telegram bot's link, e.g. https://t.me/myclavisbot, or null when none is set. */
export function telegramBotLink(): string | null {
  const name = vars['TELEGRAM_BOT_USERNAME']?.replace(/^@/, '');
  return name ? `https://t.me/${name}` : null;
}

/** How people reach the Clavis team: an email address once one is set, else the Telegram bot. */
export interface Contact {
  kind: 'email' | 'telegram';
  href: string;
  /** What the link shows: the address, or the bot's @name. */
  label: string;
}

/** The Clavis team's contact. Set `CONTACT_EMAIL` in wrangler.jsonc to switch from the bot to email. */
export function contact(): Contact | null {
  const email = vars['CONTACT_EMAIL']?.trim();
  if (email) return { kind: 'email', href: `mailto:${email}`, label: email };
  const name = vars['TELEGRAM_BOT_USERNAME']?.replace(/^@/, '');
  return name ? { kind: 'telegram', href: `https://t.me/${name}`, label: `@${name}` } : null;
}

/** When the Privacy policy and Terms of use last changed (`YYYY-MM-DD`), shown on both. */
export const POLICY_UPDATED = '2026-12-17';
