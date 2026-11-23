import { describe, expect, it } from 'vitest';
import { PHRASE_930 } from '../server/src/demo/day.ts';
import { lastFrame, OWNER, setup, TEAM_CHAT, USERS } from './helpers.ts';

const TEAM = ['Oleg', 'Anya', 'Max', 'Lena', 'Sam', 'Kate', 'Ivan', 'Dina', 'Paul', 'Vera'];

describe('9:30 tasks: preview and confirmation', () => {
  it('her phrase → preview to her with Send/Cancel and "Ready to send" on the lens; nothing sent yet', async () => {
    const s = await setup();
    await s.app.handleUpdate(s.f.text(OWNER, PHRASE_930));
    const preview = s.api.last(OWNER.id)!;
    expect(preview.text).toMatch(/^Ready to send:\n\nWork chat: I'm at the clinic until 11/);
    expect(preview.text).toContain('Oleg (only they see it): Call Jane yourself before 11.');
    expect(preview.buttons).toEqual(['Send', 'Cancel']);
    expect(lastFrame(s)).toEqual({ kind: 'confirm', title: 'Ready to send', lines: ['Team + Oleg, Anya', 'tap: send'] });
    expect(s.api.chat(TEAM_CHAT)).toHaveLength(0);
    expect(s.api.chat(USERS.Oleg!.id).filter((m) => m.text.includes('Call Jane'))).toHaveLength(0);
  });

  it('Send in Telegram (only by her, only once) → group message with "Got it", personal messages with "I’ll take it"', async () => {
    const s = await setup();
    await s.app.handleUpdate(s.f.text(OWNER, PHRASE_930));
    const send = s.button(OWNER.id, 'as:send');
    await s.app.handleUpdate(s.f.press(USERS.Oleg!, send, send.data));
    expect(s.api.toasts.at(-1)!.text).toBe('Only the sender can do this.');
    expect(s.api.chat(TEAM_CHAT)).toHaveLength(0);
    await s.app.handleUpdate(s.f.press(OWNER, send, send.data));
    await s.app.handleUpdate(s.f.press(OWNER, send, send.data));
    expect(s.api.toasts.slice(-2).map((t) => t.text)).toEqual(['Sent ✓', 'Already done.']);
    expect(s.api.chat(TEAM_CHAT)).toHaveLength(1);
    expect(s.api.last(TEAM_CHAT)!.text).toBe("I'm at the clinic until 11, on Telegram. Main thing today: the shipment for Jane by 3 PM.\n\n✓ 0 of 10 got it");
    expect(s.api.last(TEAM_CHAT)!.buttons).toEqual(['Got it']);
    expect(s.api.last(USERS.Oleg!.id)!.text).toMatch(/^From Nadya, only for you:\nCall Jane yourself/);
    expect(s.api.last(USERS.Anya!.id)!.buttons).toEqual(['I’ll take it']);
    expect(s.api.last(OWNER.id)!.text).toMatch(/^Sent ✓/);
    expect(lastFrame(s)).toMatchObject({ kind: 'team', acked: 0, expected: 10, lines: ['Silent: Oleg, Anya'], tap: 'tap: remind 2' });
  });

  it('a tap on the lens sends too; Cancel sends nothing', async () => {
    const s = await setup();
    await s.app.handleUpdate(s.f.text(OWNER, PHRASE_930));
    await s.lens.act('click');
    expect(s.api.chat(TEAM_CHAT)).toHaveLength(1);
    await s.app.handleUpdate(s.f.text(OWNER, 'Everyone: lunch at 1'));
    const cancel = s.button(OWNER.id, 'as:cancel');
    await s.app.handleUpdate(s.f.press(OWNER, cancel, cancel.data));
    expect(s.api.chat(TEAM_CHAT)).toHaveLength(1);
    expect(s.api.last(OWNER.id)!.text).toBe('Cancelled. Nothing was sent.');
    expect(lastFrame(s)).toEqual({ kind: 'idle' });
  });

  it('people who have not opened the bot are named in the preview and get no message', async () => {
    const s = await setup({ joined: TEAM.filter((n) => n !== 'Anya') });
    await s.app.handleUpdate(s.f.text(OWNER, PHRASE_930));
    expect(s.api.last(OWNER.id)!.text).toContain('Not in the bot yet: Anya. Send them their link first.');
    expect(lastFrame(s)).toMatchObject({ kind: 'confirm', lines: ['Team + Oleg, Anya', 'Not in bot: Anya', 'tap: send'] });
    await s.lens.act('click');
    expect(s.api.chat(USERS.Anya!.id)).toHaveLength(0);
    expect(lastFrame(s)).toMatchObject({ lines: ['Oleg: silent'] });
  });

  it('nothing to send → she is told, no preview', async () => {
    const s = await setup();
    await s.app.handleUpdate(s.f.text(OWNER, '   '));
    expect(s.api.last(OWNER.id)!.text).toMatch(/^I did not find anything to send/);
    expect(lastFrame(s)).toEqual({ kind: 'idle' });
  });
});

describe('9:30 tasks: answers, silence and the reminder', () => {
  async function sent() {
    const s = await setup();
    await s.app.handleUpdate(s.f.text(OWNER, PHRASE_930));
    await s.lens.act('click');
    return s;
  }

  it('"Got it" counts each team member once; the group footer and the lens follow', async () => {
    const s = await sent();
    const ack = s.button(TEAM_CHAT, 'as:ack');
    for (const n of ['Oleg', 'Max', 'Lena']) await s.app.handleUpdate(s.f.press(USERS[n]!, ack, ack.data));
    await s.app.handleUpdate(s.f.press(USERS.Oleg!, ack, ack.data));
    expect(s.api.last(TEAM_CHAT)!.text).toMatch(/✓ 3 of 10 got it$/);
    expect(s.api.ephemerals.map((e) => e.text)).toEqual(['Noted ✓', 'Noted ✓', 'Noted ✓', 'Already counted ✓']);
    expect(lastFrame(s)).toMatchObject({ kind: 'team', acked: 3, expected: 10 });
  });

  it('a press from someone outside the team list is thanked but not counted', async () => {
    const s = await sent();
    const ack = s.button(TEAM_CHAT, 'as:ack');
    await s.app.handleUpdate(s.f.press(USERS.Mike!, ack, ack.data));
    await s.app.handleUpdate(s.f.press({ id: 9999, is_bot: false, first_name: 'Guest' }, ack, ack.data));
    expect(s.api.last(TEAM_CHAT)!.text).toMatch(/✓ 0 of 10 got it$/);
    expect(s.log.filter((l) => l.includes('not in the team list'))).toHaveLength(2);
  });

  it('"I’ll take it": only the addressee, once; the lens says "Oleg took the call"', async () => {
    const s = await sent();
    const task = s.button(USERS.Oleg!.id, 'as:take');
    await s.app.handleUpdate(s.f.press(USERS.Anya!, task, task.data));
    expect(s.api.toasts.at(-1)!.text).toBe('This one is for Oleg.');
    await s.app.handleUpdate(s.f.press(USERS.Oleg!, task, task.data));
    await s.app.handleUpdate(s.f.press(USERS.Oleg!, task, task.data));
    expect(s.api.toasts.slice(-2).map((t) => t.text)).toEqual(['Thanks! Nadya will see it.', 'Already yours ✓']);
    expect(s.api.last(USERS.Oleg!.id)!).toMatchObject({ text: expect.stringMatching(/✓ You took it$/), buttons: [] });
    expect(lastFrame(s)).toMatchObject({ lines: ['Oleg took the call', 'Anya: silent'], tap: 'tap: remind Anya' });
  });

  it('tap reminds only the silent; not again for 10 minutes', async () => {
    const s = await sent();
    const task = s.button(USERS.Oleg!.id, 'as:take');
    await s.app.handleUpdate(s.f.press(USERS.Oleg!, task, task.data));
    const olegBefore = s.api.chat(USERS.Oleg!.id).length;
    await s.lens.act('click');
    expect(s.api.last(USERS.Anya!.id)!.text).toMatch(/^Reminder from Nadya:\nCourier at 12:00/);
    expect(s.api.chat(USERS.Oleg!.id)).toHaveLength(olegBefore);
    expect(lastFrame(s)).toMatchObject({ lines: ['Oleg took the call', 'Reminded: Anya'], tap: null });
    const anyaCount = s.api.chat(USERS.Anya!.id).length;
    await s.lens.act('click');
    expect(s.api.chat(USERS.Anya!.id)).toHaveLength(anyaCount);
    s.clock.advance(10 * 60_000);
    expect(await s.app.assign.remind()).toEqual(['Anya']);
    // the reminder's own button works and closes both messages
    const reminder = s.button(USERS.Anya!.id, 'as:take');
    await s.app.handleUpdate(s.f.press(USERS.Anya!, reminder, reminder.data));
    expect(s.api.chat(USERS.Anya!.id).filter((m) => m.text.endsWith('✓ You took it'))).toHaveLength(3);
  });

  it('presses on an older round after a new one are closed', async () => {
    const s = await sent();
    const oldAck = s.button(TEAM_CHAT, 'as:ack');
    await s.app.handleUpdate(s.f.text(OWNER, 'Everyone: standup moved to 10'));
    await s.lens.act('click');
    await s.app.handleUpdate(s.f.press(USERS.Max!, oldAck, oldAck.data));
    expect(s.api.toasts.at(-1)!.text).toBe('This request is closed.');
    expect(s.app.assign.current!.acked.size).toBe(0);
  });
});
