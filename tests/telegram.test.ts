import { afterEach, describe, expect, it } from 'vitest';
import { createBotApi, redactToken, TelegramError } from '../server/src/telegram.ts';
import { FAKE_TOKEN, FakeBotApi } from './fake-bot-api.ts';

let fake: FakeBotApi;
afterEach(async () => fake?.stop());

describe('Bot API client', () => {
  it('posts JSON to /bot<token>/<method> and returns result', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    const me = await api.call<{ username: string }>('getMe');
    expect(me.username).toBe('SaidDoneBot');
    expect(fake.calls[0]).toMatchObject({ method: 'getMe', token: FAKE_TOKEN });
  });

  it('drops undefined parameters', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    await api.call('sendMessage', { chat_id: 5, text: 'hi', reply_markup: undefined });
    expect(Object.keys(fake.calls[0]!.params)).toEqual(['chat_id', 'text']);
  });

  it('throws TelegramError with code and description, token redacted', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    fake.fail('sendMessage', 400, `Bad Request: chat not found for ${FAKE_TOKEN}`);
    const err = await api.call('sendMessage', { chat_id: 1, text: 'x' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TelegramError);
    const te = err as TelegramError;
    expect(te.errorCode).toBe(400);
    expect(te.method).toBe('sendMessage');
    expect(te.description).toContain('chat not found');
    expect(te.message).not.toContain(FAKE_TOKEN);
    expect(te.description).not.toContain(FAKE_TOKEN.split(':')[1]);
  });

  it('network errors never include the token', async () => {
    const api = createBotApi({ token: FAKE_TOKEN, baseUrl: 'http://127.0.0.1:9', timeoutMs: 2000 });
    const err = (await api.call('getMe').catch((e: unknown) => e)) as Error;
    expect(err.message).toMatch(/network error calling getMe/);
    expect(err.message).not.toContain(FAKE_TOKEN.split(':')[1]);
  });

  it('redact() hides the full token and its secret part', () => {
    const secret = FAKE_TOKEN.split(':')[1]!;
    expect(redactToken(`url /bot${FAKE_TOKEN}/getMe and ${secret}`, FAKE_TOKEN)).toBe('url /bot<token>/getMe and <token>');
  });
});
