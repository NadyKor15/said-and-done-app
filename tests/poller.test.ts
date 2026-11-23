import { afterEach, describe, expect, it } from 'vitest';
import { poll, skipPendingUpdates } from '../server/src/poller.ts';
import type { TgUpdate } from '../server/src/telegram.ts';
import { FakeBotApi, update, user } from './fake-bot-api.ts';

let fake: FakeBotApi;
afterEach(async () => fake?.stop());

const msg = (id: number, text: string): TgUpdate =>
  update(id, { message: { message_id: id, date: 1, chat: { id: 7, type: 'private' }, from: user(7, 'Nadya'), text } });

describe('long polling', () => {
  it('handles updates in order, advances the offset and passes allowed_updates', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    fake.push(msg(10, 'a'), msg(11, 'b'));
    const seen: string[] = [];
    const res = await poll(api, { allowedUpdates: ['message'], skipPending: false, untilIdle: true, timeoutSec: 0, onUpdate: (u) => void seen.push(u.message!.text!) });
    expect(seen).toEqual(['a', 'b']);
    expect(res.handled).toBe(2);
    const gets = fake.callsOf('getUpdates');
    expect(gets[0]!.params.allowed_updates).toEqual(['message']);
    expect(gets[1]!.params.offset).toBe(12);
  });

  it('skips updates queued before the start by default', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    fake.push(msg(20, 'old'), msg(21, 'older'));
    expect(await skipPendingUpdates(api)).toBe(22);
    const seen: TgUpdate[] = [];
    await poll(api, { allowedUpdates: ['message'], untilIdle: true, timeoutSec: 0, onUpdate: (u) => void seen.push(u) });
    expect(seen).toEqual([]);
  });

  it('a failing handler is reported and does not stop the loop', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    fake.push(msg(30, 'boom'), msg(31, 'ok'));
    const errors: number[] = [];
    const seen: string[] = [];
    await poll(api, {
      allowedUpdates: ['message'],
      skipPending: false,
      untilIdle: true,
      timeoutSec: 0,
      onUpdate: (u) => {
        if (u.message!.text === 'boom') throw new Error('handler failed');
        seen.push(u.message!.text!);
      },
      onError: (_e, u) => void errors.push(u.update_id),
    });
    expect(errors).toEqual([30]);
    expect(seen).toEqual(['ok']);
  });

  it('a Bot API error (e.g. 409 second poller) stops polling with that error', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    fake.fail('getUpdates', 409, 'Conflict: terminated by other getUpdates request', 2);
    await expect(poll(api, { allowedUpdates: ['message'], skipPending: false, timeoutSec: 0, onUpdate: () => {} })).rejects.toThrow(/409 Conflict/);
  });

  it('an aborted signal stops before polling', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    const res = await poll(api, { allowedUpdates: ['message'], skipPending: false, signal: AbortSignal.abort(), onUpdate: () => {} });
    expect(res.handled).toBe(0);
    expect(fake.callsOf('getUpdates')).toHaveLength(0);
  });
});
