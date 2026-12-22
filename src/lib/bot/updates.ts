/**
 * The parts of a Telegram `Update` the bot reads, checked with Zod
 * (https://core.telegram.org/bots/api#update). Everything else is dropped.
 */
import * as z from 'zod';

const id = z.number().int().positive();

export const telegramUserSchema = z.object({
  id,
  is_bot: z.boolean().optional(),
  language_code: z.string().max(35).optional(),
  // Only for the line that tells admins who wrote to the bot (lib/bot/inbox.ts).
  first_name: z.string().max(256).optional(),
  last_name: z.string().max(256).optional(),
  username: z.string().max(64).optional(),
});

export const messageSchema = z.object({
  message_id: z.number().int(),
  from: telegramUserSchema.optional(),
  chat: z.object({ id: z.number().int(), type: z.string().max(20) }),
  text: z.string().max(4096).optional(),
  /** An admin answers a forwarded message by replying to it (lib/bot/inbox.ts). */
  reply_to_message: z.object({ message_id: z.number().int() }).optional(),
});

export const callbackQuerySchema = z.object({
  id: z.string().max(100),
  from: telegramUserSchema,
  data: z.string().max(64).optional(),
  message: z
    .object({ message_id: z.number().int(), chat: z.object({ id: z.number().int() }) })
    .optional(),
});

export const inlineQuerySchema = z.object({
  id: z.string().max(100),
  from: telegramUserSchema,
  query: z.string().max(256),
});

export const updateSchema = z.object({
  update_id: z.number().int(),
  message: messageSchema.optional(),
  callback_query: callbackQuerySchema.optional(),
  inline_query: inlineQuerySchema.optional(),
});

export type TelegramUser = z.infer<typeof telegramUserSchema>;
export type Message = z.infer<typeof messageSchema>;
export type CallbackQuery = z.infer<typeof callbackQuerySchema>;
export type InlineQuery = z.infer<typeof inlineQuerySchema>;
export type Update = z.infer<typeof updateSchema>;

/** The updates the webhook asks Telegram for (`pnpm bot:setup`). */
export const ALLOWED_UPDATES = ['message', 'callback_query', 'inline_query'] as const;

/** `/start abc` → { command: 'start', arg: 'abc' }; `/help@myclavisbot` → 'help'. */
export function parseCommand(
  text: string | undefined,
  botUsername: string | null,
): { command: string; arg: string } | null {
  const match = /^\/([a-z_]{1,32})(?:@([A-Za-z0-9_]{3,64}))?(?:\s+(\S[\s\S]*))?$/.exec(
    text?.trim() ?? '',
  );
  if (!match) return null;
  const [, command = '', mention, arg = ''] = match;
  if (mention && botUsername && mention.toLowerCase() !== botUsername.toLowerCase()) return null;
  return { command, arg: arg.trim() };
}
