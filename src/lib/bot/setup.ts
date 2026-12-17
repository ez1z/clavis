/**
 * The Bot API calls that set @myclavisbot up (`pnpm bot:setup`): webhook,
 * command menu, description, short description and menu button, in Turkmen
 * (Telegram's default, for every app language without its own), Russian and
 * English. Pure, so tests can check every call without Telegram.
 */
import en from '../../i18n/en.json' with { type: 'json' };
import ru from '../../i18n/ru.json' with { type: 'json' };
import tk from '../../i18n/tk.json' with { type: 'json' };
import { ALLOWED_UPDATES } from './updates.ts';

type Messages = typeof en;

/** Commands in the order the menu shows them. */
export const COMMANDS = ['start', 'deadlines', 'settings', 'language', 'help', 'privacy'] as const;

/** Telegram's limits for the texts set here. */
export const LIMITS = { command: 256, description: 512, shortDescription: 120 } as const;

/** `language_code` undefined = the default for everyone else; Turkmen is Clavis's default. */
const LOCALES: { code: string | undefined; messages: Messages }[] = [
  { code: undefined, messages: tk },
  { code: 'ru', messages: ru },
  { code: 'en', messages: en },
];

export type BotCall = [method: string, params: Record<string, unknown>];

export function setupCalls(siteUrl: string, webhookSecret: string): BotCall[] {
  const site = siteUrl.replace(/\/$/, '');
  if (!/^https:\/\//.test(site))
    throw new Error('Telegram needs an https:// site for the webhook and Mini App');
  if (!/^[A-Za-z0-9_-]{16,256}$/.test(webhookSecret)) {
    throw new Error('TELEGRAM_WEBHOOK_SECRET must be 16–256 characters of A–Z, a–z, 0–9, _ and -');
  }
  const calls: BotCall[] = [
    [
      'setWebhook',
      {
        url: `${site}/api/telegram/webhook`,
        secret_token: webhookSecret,
        allowed_updates: [...ALLOWED_UPDATES],
        max_connections: 20,
      },
    ],
    [
      'setChatMenuButton',
      { menu_button: { type: 'web_app', text: 'Clavis', web_app: { url: `${site}/tg` } } },
    ],
  ];
  for (const { code, messages } of LOCALES) {
    const lang = code ? { language_code: code } : {};
    calls.push(
      [
        'setMyCommands',
        {
          commands: COMMANDS.map((command) => ({
            command,
            description: messages[`bot.cmd.${command}`],
          })),
          ...lang,
        },
      ],
      ['setMyDescription', { description: messages['bot.description'], ...lang }],
      ['setMyShortDescription', { short_description: messages['bot.shortDescription'], ...lang }],
    );
  }
  return calls;
}

/** Steps BotFather has no Bot API method for; printed by the script. */
export const MANUAL_STEPS = [
  'BotFather › /setinline › @<bot> › placeholder: "University or program" (turns inline search on)',
  'BotFather › /mybots › @<bot> › Bot Settings › Configure Mini App › Enable, URL https://<site>/tg (needed for t.me/<bot>?startapp= links)',
  'BotFather › /setdomain › @<bot> › <site host> (the Login Widget on the website)',
  'BotFather › /setuserpic › @<bot> › the Clavis logo (a square PNG made from public/logo-mark.svg)',
];
