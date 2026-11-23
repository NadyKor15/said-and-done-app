import { afterEach, describe, expect, it } from 'vitest';
import { AckTally } from '../server/src/ack.ts';
import { PickupBoard } from '../server/src/pickup.ts';
import { handlePickupCallback, pickupKeyboard, sendPickupButtons } from '../server/src/probes/buttons.ts';
import { ackText, expectedMembers, handleAckCallback, sendAckMessage } from '../server/src/probes/group.ts';
import type { TgCallbackQuery, TgChat } from '../server/src/telegram.ts';
import { FakeBotApi, user } from './fake-bot-api.ts';

let fake: FakeBotApi;
afterEach(async () => fake?.stop());

const GROUP: TgChat = { id: -1001, type: 'supergroup', title: 'Team' };
const cbq = (id: string, from: number, name: string, data: string, messageId = 100, chat: TgChat = GROUP): TgCallbackQuery => ({
  id,
  from: user(from, name),
  message: { message_id: messageId, date: 1, chat },
  chat_instance: 'ci',
  data,
});

describe('probe buttons (fallback card without a widget)', () => {
  it('sends the question with "I’ll take it" and "Share live location"', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    await sendPickupButtons(api, -1001, new PickupBoard({ kid: 'Ronan', at: '4:30', place: 'Daycare', recipients: [] }));
    const p = fake.callsOf('sendMessage')[0]!.params;
    expect(p.text).toBe('Ronan at 4:30 – no one to pick up yet');
    expect(p.reply_markup.inline_keyboard.flat().map((b: { callback_data: string }) => b.callback_data)).toEqual(['take', 'loc']);
  });

  it('first press: message changes for everyone, ephemeral reply to the presser (callback_query_id, no chat_id)', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    const board = new PickupBoard({ kid: 'Ronan', at: '4:30', place: 'Daycare', recipients: [] });
    const line = await handlePickupCallback(api, cbq('c1', 12, 'Mike', 'take'), board, true);
    expect(line).toMatch(/first → message updated, reply ephemeral/);
    expect(fake.callsOf('editMessageText')[0]!.params).toMatchObject({ chat_id: -1001, message_id: 100, text: 'Mike is picking up Ronan ✓', reply_markup: pickupKeyboard(true) });
    const eph = fake.callsOf('sendMessage')[0]!.params;
    expect(eph).toEqual({ text: 'You’re picking up Ronan at 4:30 ✓', ephemeral_message_parameters: { callback_query_id: 'c1' } });
    expect(fake.callsOf('answerCallbackQuery')[0]!.params).toEqual({ callback_query_id: 'c1' });
  });

  it('second presser hears who took it; nothing is edited again', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    const board = new PickupBoard({ kid: 'Ronan', at: '4:30', place: 'Daycare', recipients: [] });
    await handlePickupCallback(api, cbq('c1', 12, 'Mike', 'take'), board, true);
    const line = await handlePickupCallback(api, cbq('c2', 13, 'Nanny', 'take'), board, true);
    expect(line).toMatch(/already Mike/);
    expect(fake.callsOf('editMessageText')).toHaveLength(1);
    expect(fake.callsOf('sendMessage')[1]!.params.text).toBe('Mike already took it');
  });

  it('if the ephemeral send fails, the presser still gets a toast', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    fake.fail('sendMessage', 400, 'Bad Request: EPHEMERAL_NOT_ALLOWED');
    const board = new PickupBoard({ kid: 'Ronan', at: '4:30', place: 'Daycare', recipients: [] });
    const line = await handlePickupCallback(api, cbq('c1', 12, 'Mike', 'take'), board, true);
    expect(line).toMatch(/toast \(ephemeral failed: 400 Bad Request: EPHEMERAL_NOT_ALLOWED\)/);
    expect(fake.callsOf('answerCallbackQuery')[0]!.params).toEqual({ callback_query_id: 'c1', text: 'You’re picking up Ronan at 4:30 ✓' });
  });

  it('--no-ephemeral uses only the toast; "loc" gives the hint', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    const board = new PickupBoard({ kid: 'Ronan', at: '4:30', place: 'Daycare', recipients: [] });
    await handlePickupCallback(api, cbq('c1', 12, 'Mike', 'loc'), board, false);
    expect(fake.callsOf('sendMessage')).toHaveLength(0);
    expect(fake.callsOf('answerCallbackQuery')[0]!.params.text).toMatch(/Share My Live Location/);
  });
});

describe('probe group ("Got it" count)', () => {
  it('expected = member count minus the bot, unless --expect', async () => {
    fake = new FakeBotApi();
    fake.memberCount = 11;
    const api = await fake.api();
    expect(await expectedMembers(api, -1001, null)).toBe(10);
    expect(await expectedMembers(api, -1001, 9)).toBe(9);
  });

  it('counts each person once and edits the message with the tally', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    const tally = new AckTally({ expected: 10 });
    const base = 'I’m at the clinic until 11.';
    const sent = await sendAckMessage(api, -1001, base, 'Got it', tally);
    expect(fake.callsOf('sendMessage')[0]!.params.reply_markup.inline_keyboard[0][0]).toMatchObject({ text: 'Got it', callback_data: 'ack' });
    const ctx = { messageId: sent.message_id, chatId: -1001, base, label: 'Got it', tally, ephemeral: true };

    const l1 = await handleAckCallback(api, cbq('a1', 21, 'Oleg', 'ack', sent.message_id), ctx);
    expect(l1).toMatch(/^ack by Oleg \(21\) → Accepted 1 of 10/);
    expect(fake.callsOf('editMessageText')[0]!.params.text).toBe(`${base}\n\nAccepted 1 of 10\n✓ Oleg`);

    const l2 = await handleAckCallback(api, cbq('a2', 21, 'Oleg', 'ack', sent.message_id), ctx);
    expect(l2).toMatch(/^ack again/);
    expect(fake.callsOf('editMessageText')).toHaveLength(1);
    expect(fake.callsOf('sendMessage').at(-1)!.params).toEqual({ text: 'Already counted ✓', ephemeral_message_parameters: { callback_query_id: 'a2' } });

    expect(await handleAckCallback(api, cbq('a3', 22, 'Anya', 'ack', 999), ctx)).toBeNull(); // another message
  });

  it('with a roster, names who is silent', () => {
    const t = new AckTally({ roster: [{ userId: 1, name: 'Oleg' }, { userId: 2, name: 'Anya' }, { userId: 3, name: 'Max' }] });
    t.press({ userId: 1, name: 'Oleg' });
    expect(t.summary()).toBe('Accepted 1 of 3 · silent: Anya, Max');
    expect(ackText('Base', t)).toBe('Base\n\nAccepted 1 of 3 · silent: Anya, Max\n✓ Oleg');
  });
});
