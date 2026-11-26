import { describe, expect, it, vi } from 'vitest';
import { describeUpdate, parsePickup } from '../server/src/core/day.ts';
import { cb, parseCb } from '../server/src/core/tg.ts';
import { Roster } from '../server/src/core/roster.ts';
import { demoPeople, PHRASE_930 } from '../server/src/demo/day.ts';
import { lastFrame, OWNER, setup, USERS } from './helpers.ts';

describe('her words pick the moment', () => {
  it('quiet / pickup / tasks', async () => {
    const s = await setup();
    expect(await s.app.say('Quiet mode until 4')).toBe('quiet');
    expect(await s.app.say('Who picks up Ronan at 4:30?')).toBe('pickup');
    expect(await s.app.say('Oleg: send the invoice')).toBe('assign');
  });

  it('a pin from her sets the pickup place; a live location from her or a pin from someone else does not', async () => {
    const s = await setup();
    const before = { ...s.app.core.config.daycare };
    await s.app.handleUpdate(s.f.liveStart(OWNER, 1, 2).update);
    await s.app.handleUpdate(s.f.pin(USERS.Mike!, 3, 4));
    expect(s.app.core.config.daycare).toEqual(before);
    await s.app.handleUpdate(s.f.pin(OWNER, 25.71, -80.29));
    expect(s.app.core.config.daycare).toMatchObject({ lat: 25.71, lon: -80.29, name: before.name, radiusM: before.radiusM });
    expect(s.api.last(OWNER.id)!.text).toBe(`${before.name} is here now ✓ Arrival counts within ${before.radiusM} m.`);
  });

  it('pickup phrases in English and Russian', () => {
    const kids = [{ name: 'Ronan', aliases: ['Ронан', 'Ронана'] }];
    expect(parsePickup('Who picks up Ronan at 4:30?', kids)).toEqual({ kid: 'Ronan', at: '4:30' });
    expect(parsePickup("who's picking up ronan", kids)).toEqual({ kid: 'Ronan', at: null });
    expect(parsePickup('Кто заберёт Ронана в 16:30?', kids)).toEqual({ kid: 'Ronan', at: '16:30' });
    expect(parsePickup('Who will pick up Mia by 5?', kids)).toEqual({ kid: 'Mia', at: '5' });
    expect(parsePickup('Pick up milk', kids)).toBeNull();
    // what speech to text actually writes for "at four thirty" (live take 26.11: the card said "at 4")
    expect(parsePickup('Who picks up Ronan at 4.30?', kids)).toEqual({ kid: 'Ronan', at: '4:30' });
    expect(parsePickup('Who picks up Ronan at 4 30?', kids)).toEqual({ kid: 'Ronan', at: '4:30' });
    expect(parsePickup('Who picks up Ronan at four thirty?', kids)).toEqual({ kid: 'Ronan', at: '4:30' });
    expect(parsePickup('Who picks up Ronan at four?', kids)).toEqual({ kid: 'Ronan', at: '4' });
    expect(parsePickup('Кто заберёт Ронана в 16.30?', kids)).toEqual({ kid: 'Ronan', at: '16:30' });
  });
});

describe('joining the bot', () => {
  it('/start with the person’s own code joins them and greets', async () => {
    const s = await setup({ joined: [] });
    const anya = demoPeople().find((p) => p.name === 'Anya')!;
    await s.app.handleUpdate(s.f.start(USERS.Anya!, anya.startCode));
    expect(s.app.core.roster.byKey('anya')!.started).toBe(true);
    expect(s.api.last(USERS.Anya!.id)!.text).toBe("Hi Anya! Nadya added you to Said & Done. You'll get short work tasks with one button to answer here.");
  });

  it('/start without a code, or with someone else’s code already used, does not join', async () => {
    const s = await setup({ joined: ['Oleg'] });
    await s.app.handleUpdate(s.f.start({ id: 7777, is_bot: false, first_name: 'Oleg' }));
    expect(s.api.last(7777)!.text).toBe('Hi! Ask Nadya for your personal link to join.');
    const olegCode = demoPeople().find((p) => p.name === 'Oleg')!.startCode;
    await s.app.handleUpdate(s.f.start({ id: 7778, is_bot: false, first_name: 'Eve' }, olegCode));
    expect(s.app.core.roster.byKey('oleg')!.telegramId).toBe(USERS.Oleg!.id);
    expect(s.api.last(7778)!.text).toMatch(/^Hi! Ask Nadya/);
  });

  it('botinvite from her joins by name; an invite from someone else is ignored', async () => {
    const s = await setup({ joined: [] });
    await s.app.handleUpdate(s.f.invited(USERS.Nanny!, OWNER));
    expect(s.app.core.roster.byKey('nanny')!.started).toBe(true);
    expect(s.api.last(USERS.Nanny!.id)!.text).toMatch(/short family requests, like "Who picks up Ronan\?"/);
    await s.app.handleUpdate(s.f.invited(USERS.Mike!, USERS.Oleg!));
    expect(s.app.core.roster.byKey('mike')!.started).toBe(false);
  });

  it('roster: same Telegram account cannot be two people; a first name matching two people binds no one', () => {
    const r = new Roster([
      { key: 'a', name: 'Sam', circle: 'team' },
      { key: 'b', name: 'Sam', circle: 'family' },
    ]);
    expect(r.match({ id: 5, first_name: 'Sam' })).toBeUndefined();
    r.join(r.byKey('a')!, { id: 5 });
    expect(() => r.join(r.byKey('b')!, { id: 5 })).toThrow(/already a/);
    expect(() => new Roster([{ key: 'A!', name: 'x', circle: 'team' }])).toThrow(/a-z 0-9/);
  });
});

describe('her messages to the bot', () => {
  it('voice without speech-to-text → a hint; with it → the same path as text', async () => {
    const s = await setup();
    await s.app.handleUpdate(s.f.voice(OWNER, 'file-1'));
    expect(s.api.last(OWNER.id)!.text).toMatch(/^Voice notes need speech-to-text/);
    const stt = { transcribe: vi.fn(async () => PHRASE_930) };
    const t = await setup();
    (t.app as unknown as { opts: { stt: typeof stt } }).opts.stt = stt;
    await t.app.handleUpdate(t.f.voice(OWNER, 'file-2'));
    expect(stt.transcribe).toHaveBeenCalledWith('file-2');
    expect(lastFrame(t)).toMatchObject({ kind: 'confirm' });
  });

  it('messages from other people to the bot are not treated as her commands', async () => {
    const s = await setup();
    await s.app.handleUpdate(s.f.text(USERS.Oleg!, 'Everyone: free pizza'));
    expect(lastFrame(s)).toEqual({ kind: 'idle' });
  });
});

describe('logs and updates', () => {
  it('a log line never contains message text', async () => {
    const s = await setup();
    const u = s.f.text(OWNER, PHRASE_930);
    expect(describeUpdate(u)).toBe(`update ${u.update_id} message, chat 1001 (private), msg ${u.message!.message_id}, from 1001, text ${[...PHRASE_930].length} chars`);
    await s.app.handleUpdate(u);
    await s.app.handleUpdate(s.f.businessMessage('bc-1', USERS.Oleg!, USERS.Oleg!.id, 'Jane will take it on Dec 5 if 5% off, ok?'));
    const all = s.log.join('\n');
    for (const secret of ['clinic', 'Jane', 'Courier', 'Dec 5']) expect(all).not.toContain(secret);
  });

  it('the same update twice is handled once', async () => {
    const s = await setup();
    const u = s.f.text(OWNER, 'Everyone: lunch at 1');
    await s.app.handleUpdate(u);
    await s.app.handleUpdate(u);
    expect(s.api.chat(OWNER.id).filter((m) => m.text.startsWith('Ready to send'))).toHaveLength(1);
  });

  it('callback data: at most 64 bytes, unknown data is answered and ignored', async () => {
    expect(parseCb(cb('as', 'take', 12, 'oleg'))).toEqual({ moment: 'as', action: 'take', round: 12, arg: 'oleg' });
    expect(parseCb('rm -rf')).toBeNull();
    expect(() => cb('as', 'take', 1, 'x'.repeat(70))).toThrow(/64 bytes/);
    const s = await setup();
    await s.app.handleUpdate(s.f.press(USERS.Oleg!, { chatId: USERS.Oleg!.id, messageId: 1 }, 'junk'));
    expect(s.api.toasts.at(-1)).toMatchObject({ text: null });
  });
});
