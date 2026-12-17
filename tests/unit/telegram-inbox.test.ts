import { describe, expect, test } from 'vitest';
import {
  botCaller,
  handleUpdate,
  REPLY_KEY_PREFIX,
  secretMatches,
  telegramUpdate,
  type InboxDeps,
} from '../../src/lib/telegram-inbox.ts';

const ADMIN = '111';
const VISITOR = '222';

function setup(options: { admins?: string[]; allow?: boolean; failFor?: string } = {}) {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const kv = new Map<string, string>();
  let nextId = 1000;
  const deps: InboxDeps = {
    admins: async () => options.admins ?? [ADMIN],
    call: async (method, body) => {
      calls.push({ method, body });
      if (options.failFor && body['chat_id'] === options.failFor) throw new Error('403');
      nextId += 1;
      return { message_id: nextId };
    },
    store: {
      get: async (key) => kv.get(key) ?? null,
      put: async (key, value) => {
        kv.set(key, value);
      },
    },
    allow: async () => options.allow ?? true,
  };
  return { deps, calls, kv };
}

function update(
  chatId: string,
  text: string,
  extra: Record<string, unknown> = {},
): ReturnType<typeof telegramUpdate.parse> {
  return telegramUpdate.parse({
    update_id: 1,
    message: {
      message_id: 50,
      chat: { id: Number(chatId), type: 'private' },
      from: { id: Number(chatId), first_name: 'Aýna', username: 'ayna', language_code: 'ru' },
      text,
      ...extra,
    },
  });
}

describe('bot inbox', () => {
  test("a visitor's message goes to the admin with who sent it, and the visitor hears once", async () => {
    const { deps, calls, kv } = setup();
    expect(await handleUpdate(update(VISITOR, 'Is METU approved?'), deps)).toBe('forwarded');
    expect(calls[0]).toMatchObject({ method: 'sendMessage', body: { chat_id: ADMIN } });
    expect(String(calls[0]?.body['text'])).toContain('Aýna @ayna');
    expect(calls[1]).toMatchObject({
      method: 'copyMessage',
      body: { chat_id: ADMIN, from_chat_id: VISITOR, message_id: 50 },
    });
    expect(calls[2]).toMatchObject({ method: 'sendMessage', body: { chat_id: VISITOR } });
    expect(String(calls[2]?.body['text'])).toContain('Спасибо');
    expect(kv.get(`${REPLY_KEY_PREFIX}${ADMIN}:1001`)).toBe(VISITOR);
    expect(kv.get(`${REPLY_KEY_PREFIX}${ADMIN}:1002`)).toBe(VISITOR);

    calls.length = 0;
    await handleUpdate(update(VISITOR, 'One more thing'), deps);
    expect(calls.map((c) => c.body['chat_id'])).toEqual([ADMIN, ADMIN]);
  });

  test("an admin's reply goes back to the visitor", async () => {
    const { deps, calls } = setup();
    await handleUpdate(update(VISITOR, 'Hello'), deps);
    calls.length = 0;
    const reply = update(ADMIN, 'Yes, it is.', { reply_to_message: { message_id: 1002 } });
    expect(await handleUpdate(reply, deps)).toBe('replied');
    expect(calls[0]).toMatchObject({
      method: 'copyMessage',
      body: { chat_id: VISITOR, from_chat_id: ADMIN, message_id: 50 },
    });
    expect(calls[1]).toMatchObject({ method: 'sendMessage', body: { chat_id: ADMIN } });
  });

  test('an admin message that answers nothing gets the help line', async () => {
    const { deps, calls } = setup();
    expect(await handleUpdate(update(ADMIN, 'hi'), deps)).toBe('admin-help');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body['chat_id']).toBe(ADMIN);
  });

  test('commands are answered and not forwarded', async () => {
    const { deps, calls } = setup();
    expect(await handleUpdate(update(VISITOR, '/start'), deps)).toBe('command');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body['chat_id']).toBe(VISITOR);
  });

  test('rate-limited, group and bot messages are dropped', async () => {
    const limited = setup({ allow: false });
    expect(await handleUpdate(update(VISITOR, 'spam'), limited.deps)).toBe('limited');
    expect(limited.calls).toHaveLength(0);

    const group = setup();
    const inGroup = update(VISITOR, 'hi', { chat: { id: Number(VISITOR), type: 'group' } });
    expect(await handleUpdate(inGroup, group.deps)).toBe('ignored');

    const bot = setup();
    const fromBot = update(VISITOR, 'hi', { from: { id: Number(VISITOR), is_bot: true } });
    expect(await handleUpdate(fromBot, bot.deps)).toBe('ignored');
  });

  test('with no admin able to receive it, the visitor is told', async () => {
    const { deps, calls } = setup({ failFor: ADMIN });
    expect(await handleUpdate(update(VISITOR, 'hello'), deps)).toBe('no-admins');
    expect(calls.at(-1)?.body['chat_id']).toBe(VISITOR);

    const none = setup({ admins: [] });
    expect(await handleUpdate(update(VISITOR, 'hello'), none.deps)).toBe('no-admins');
  });
});

describe('webhook helpers', () => {
  test('the secret must match exactly', () => {
    expect(secretMatches('abc', 'abc')).toBe(true);
    expect(secretMatches('abd', 'abc')).toBe(false);
    expect(secretMatches(null, 'abc')).toBe(false);
    expect(secretMatches('abc', undefined)).toBe(false);
    expect(secretMatches('', '')).toBe(false);
  });

  test('a failed Bot API call throws without the token', async () => {
    const call = botCaller('123:secret-token', async () =>
      Response.json({ ok: false, description: 'Forbidden' }, { status: 403 }),
    );
    await expect(call('sendMessage', {})).rejects.toThrow('Telegram sendMessage 403: Forbidden');
    await expect(call('sendMessage', {})).rejects.not.toThrow(/secret-token/);
  });
});
