import { describe, expect, it, vi } from 'vitest';
import { HOUR, MINUTE } from '../server/src/core/clock.ts';
import { nextLocalTime, parseQuiet } from '../server/src/core/moments/quiet.ts';
import { ConsentPlanner, LlmPlanner, RulePlanner } from '../server/src/core/planner.ts';
import { NANNY_1502, OLEG_1310 } from '../server/src/demo/day.ts';
import { CLIENT, lastFrame, OWNER, setup, USERS } from './helpers.ts';

describe('13:10 decision', () => {
  it('Oleg’s message → three options on the lens; swipes stop at the ends; tap sends as her', async () => {
    const s = await setup({ start: '13:00' });
    await s.app.handleUpdate(s.f.businessMessage('bc-1', USERS.Oleg!, USERS.Oleg!.id, OLEG_1310));
    expect(lastFrame(s)).toEqual({ kind: 'decision', from: 'Oleg', summary: 'Jane: ship Dec 5 if 5% off', options: ['Yes', 'No', '3%'], selected: 0 });
    await s.lens.act('up');
    expect(lastFrame(s)).toMatchObject({ selected: 0 });
    for (let i = 0; i < 4; i++) await s.lens.act('down');
    expect(lastFrame(s)).toMatchObject({ selected: 2 });
    expect(s.lens.state().tap).toBe('tap: send 3%');
    await s.lens.act('click');
    const sent = s.api.callsOf('sendMessage').at(-1)!.params;
    expect(sent).toEqual({ business_connection_id: 'bc-1', chat_id: USERS.Oleg!.id, text: 'Offer Jane 3% off for Dec 5.' });
    expect(lastFrame(s)).toEqual({ kind: 'notice', icon: 'chat', title: 'Replied to Oleg ✓', lines: ['Offer Jane 3% off for Dec 5.'] });
    // a second tap does nothing: the decision is closed
    const before = s.api.calls.length;
    await s.lens.act('click');
    expect(s.api.calls.length).toBe(before);
  });

  it('more than 24 h after his message: nothing is sent, she sees why', async () => {
    const s = await setup({ start: '13:00' });
    await s.app.handleUpdate(s.f.businessMessage('bc-1', USERS.Oleg!, USERS.Oleg!.id, OLEG_1310));
    s.clock.advance(24 * HOUR + MINUTE);
    await s.lens.act('click');
    expect(s.api.callsOf('sendMessage').filter((c) => c.params.business_connection_id)).toHaveLength(0);
    expect(lastFrame(s)).toEqual({ kind: 'notice', icon: 'chat', title: "Can't reply as you", lines: ['Oleg wrote over 24 h ago', 'Reply in Telegram yourself'] });
    expect(s.api.last(OWNER.id)!.text).toMatch(/only within 24 hours of their last message/);
  });

  it('exactly at 24 h it still sends', async () => {
    const s = await setup({ start: '13:00' });
    await s.app.handleUpdate(s.f.businessMessage('bc-1', USERS.Oleg!, USERS.Oleg!.id, OLEG_1310));
    s.clock.advance(24 * HOUR);
    expect(await s.app.decision.choose(0)).toBe('sent');
  });

  it('no "reply" right or a disabled connection blocks the reply', async () => {
    const s = await setup({ start: '13:00', connect: false });
    await s.app.handleUpdate(s.f.businessConnection('bc-1', OWNER, { can_read_messages: true }));
    await s.app.handleUpdate(s.f.businessMessage('bc-1', USERS.Oleg!, USERS.Oleg!.id, OLEG_1310));
    expect(await s.app.decision.choose(1)).toBe('no-reply-right');
    await s.app.handleUpdate(s.f.businessConnection('bc-1', OWNER, { can_reply: true }, false));
    await s.app.handleUpdate(s.f.businessMessage('bc-1', USERS.Oleg!, USERS.Oleg!.id, OLEG_1310));
    // a disabled connection still delivers nothing to act on: the reply is blocked
    expect(s.app.decision.current).not.toBeNull();
    expect(await s.app.decision.choose(1)).toBe('disabled');
  });

  it('her own messages, edits and non-questions do not touch the lens', async () => {
    const s = await setup({ start: '13:00' });
    const before = s.frames.length;
    await s.app.handleUpdate(s.f.businessMessage('bc-1', OWNER, USERS.Oleg!.id, 'Should we? I think yes'));
    await s.app.handleUpdate(s.f.businessMessage('bc-1', USERS.Oleg!, USERS.Oleg!.id, 'Thanks, done.'));
    expect(s.frames.length).toBe(before);
  });

  it('a connection made before a restart is fetched by id; someone else’s connection is ignored', async () => {
    const s = await setup({ start: '13:00', connect: false });
    s.api.businessConnections.set('bc-old', { id: 'bc-old', user: OWNER, user_chat_id: OWNER.id, date: 1, rights: { can_reply: true }, is_enabled: true });
    await s.app.handleUpdate(s.f.businessMessage('bc-old', USERS.Oleg!, USERS.Oleg!.id, OLEG_1310));
    expect(lastFrame(s)).toMatchObject({ kind: 'decision' });
    await s.app.handleUpdate(s.f.businessConnection('bc-other', USERS.Max!));
    await s.app.handleUpdate(s.f.businessMessage('bc-other', USERS.Oleg!, USERS.Oleg!.id, 'Ok to ship?'));
    expect(s.log.some((l) => l.includes('unknown connection'))).toBe(true);
  });

  it('Oleg’s text goes to a model only with his consent', async () => {
    const complete = vi.fn(async () => '{"needsDecision":false}');
    const llm = new LlmPlanner({ name: 'fake', complete });
    const planner = new ConsentPlanner({ own: llm, rules: new RulePlanner(), hasConsent: () => false });
    const s = await setup({ start: '13:00', planner });
    await s.app.handleUpdate(s.f.businessMessage('bc-1', USERS.Oleg!, USERS.Oleg!.id, OLEG_1310));
    expect(complete).not.toHaveBeenCalled();
    expect(lastFrame(s)).toMatchObject({ kind: 'decision', summary: 'Jane: ship Dec 5 if 5% off' });
  });
});

describe('15:00 quiet mode', () => {
  it('parses her phrase', () => {
    expect(parseQuiet('Quiet mode until 4')).toEqual({ on: true, untilHour: 4, untilMinute: 0, meridiem: null });
    expect(parseQuiet('quiet till 4:30 pm')).toEqual({ on: true, untilHour: 4, untilMinute: 30, meridiem: 'pm' });
    expect(parseQuiet('Тихий режим до 16')).toEqual({ on: true, untilHour: 16, untilMinute: 0, meridiem: null });
    expect(parseQuiet('quiet')).toEqual({ on: true, untilHour: null, untilMinute: 0, meridiem: null });
    expect(parseQuiet('Quiet mode off')).toEqual({ on: false });
    expect(parseQuiet('quietly call Oleg')).toBeNull();
  });

  it('"until 4" at 3 PM is 4 PM today; "until 9" at 3 PM is 9 PM', () => {
    const now = Date.parse('2026-11-24T15:00:30-05:00');
    expect(new Date(nextLocalTime(now, 'America/New_York', 4, 0, null)).toISOString()).toBe('2026-11-24T21:00:00.000Z');
    expect(new Date(nextLocalTime(now, 'America/New_York', 9, 0, null)).toISOString()).toBe('2026-11-25T02:00:00.000Z');
    expect(new Date(nextLocalTime(now, 'America/New_York', 9, 0, 'am')).toISOString()).toBe('2026-11-25T14:00:00.000Z');
  });

  async function quiet() {
    const s = await setup({ start: '15:00' });
    await s.app.handleUpdate(s.f.text(OWNER, 'Quiet mode until 4'));
    return s;
  }

  it('on: the lens shows quiet mode, she gets a confirmation', async () => {
    const s = await quiet();
    expect(lastFrame(s)).toEqual({ kind: 'quiet', urgent: null });
    expect(s.api.last(OWNER.id)!.text).toBe('Quiet mode on until 4:00 PM. People who write get one short reply from you; urgent messages still reach the glasses.');
  });

  it('businessChats: a chat outside the list gets no reply and no lens, a listed chat works as usual', async () => {
    const s = await quiet();
    s.app.core.config.businessChats = [USERS.Mike!.id];
    const frames = s.frames.length;
    await s.app.handleUpdate(s.f.businessMessage('bc-1', CLIENT, CLIENT.id, 'Hi, are you free?'));
    expect(s.api.callsOf('sendMessage').filter((c) => c.params.business_connection_id)).toHaveLength(0);
    expect(s.frames.length).toBe(frames);
    await s.app.handleUpdate(s.f.businessMessage('bc-1', USERS.Mike!, USERS.Mike!.id, 'Where are the keys?'));
    const replies = s.api.callsOf('sendMessage').filter((c) => c.params.business_connection_id);
    expect(replies.map((c) => c.params.chat_id)).toEqual([USERS.Mike!.id]);
  });

  it('a normal message gets one automatic reply as her per chat and nothing on the lens', async () => {
    const s = await quiet();
    const frames = s.frames.length;
    await s.app.handleUpdate(s.f.businessMessage('bc-1', CLIENT, CLIENT.id, "Hi! Can we move tomorrow's call to 11?"));
    await s.app.handleUpdate(s.f.businessMessage('bc-1', CLIENT, CLIENT.id, 'Also, is 11:30 ok?'));
    const replies = s.api.callsOf('sendMessage').filter((c) => c.params.business_connection_id);
    expect(replies).toHaveLength(1);
    expect(replies[0]!.params).toMatchObject({ chat_id: CLIENT.id, text: expect.stringMatching(/^I'm in a meeting/) });
    expect(s.frames.length).toBe(frames);
    expect(s.app.decision.current).toBeNull();
  });

  it('urgent breaks through; the same update twice changes the lens once; a tap clears it', async () => {
    const s = await quiet();
    const u = s.f.businessMessage('bc-1', USERS.Nanny!, USERS.Nanny!.id, NANNY_1502);
    await s.app.handleUpdate(u);
    await s.app.handleUpdate(u);
    expect(lastFrame(s)).toEqual({ kind: 'quiet', urgent: { from: 'Nanny', line: 'Daycare closes today at 4:30' } });
    expect(s.frames.filter((f) => f.kind === 'quiet' && f.urgent)).toHaveLength(1);
    expect(s.log.some((l) => /repeated, skipped/.test(l))).toBe(true);
    expect(s.api.callsOf('sendMessage').filter((c) => c.params.business_connection_id)).toHaveLength(0);
    await s.lens.act('click');
    expect(lastFrame(s)).toEqual({ kind: 'quiet', urgent: null });
  });

  it('ends by time on the clock tick, or by "quiet off"; after it a question is a decision again', async () => {
    const s = await quiet();
    s.clock.advance(59 * MINUTE);
    await s.app.tick();
    expect(s.app.quiet.isOn()).toBe(true);
    s.clock.advance(MINUTE);
    await s.app.tick();
    expect(s.app.quiet.isOn()).toBe(false);
    expect(lastFrame(s)).toEqual({ kind: 'idle' });
    await s.app.handleUpdate(s.f.businessMessage('bc-1', USERS.Oleg!, USERS.Oleg!.id, OLEG_1310));
    expect(lastFrame(s)).toMatchObject({ kind: 'decision' });
    await s.app.handleUpdate(s.f.text(OWNER, 'quiet'));
    await s.app.handleUpdate(s.f.text(OWNER, 'Quiet mode off'));
    expect(s.app.quiet.isOn()).toBe(false);
    expect(s.api.last(OWNER.id)!.text).toBe('Quiet mode off.');
  });

  it('without the reply right there is no automatic reply, and it is logged', async () => {
    const s = await setup({ start: '15:00', connect: false });
    await s.app.handleUpdate(s.f.businessConnection('bc-1', OWNER, { can_read_messages: true }));
    await s.app.handleUpdate(s.f.text(OWNER, 'quiet'));
    await s.app.handleUpdate(s.f.businessMessage('bc-1', CLIENT, CLIENT.id, 'Hi'));
    expect(s.api.callsOf('sendMessage').filter((c) => c.params.business_connection_id)).toHaveLength(0);
    expect(s.log.some((l) => l.includes('no auto-reply') && l.includes('no-reply-right'))).toBe(true);
  });
});
