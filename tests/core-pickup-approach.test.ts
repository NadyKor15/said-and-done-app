import { describe, expect, it } from 'vitest';
import { MINUTE } from '../server/src/core/clock.ts';
import { southOf } from '../server/src/demo/day.ts';
import { lastFrame, OWNER, setup, USERS, type Setup } from './helpers.ts';

const FAMILY = ['Mike', 'Grandma', 'Nanny'];

async function asked(opts: { joined?: string[] } = {}): Promise<Setup> {
  const s = await setup({ start: '15:05', ...opts });
  await s.app.handleUpdate(s.f.text(OWNER, 'Who picks up Ronan at 4:30?'));
  return s;
}

async function taken(): Promise<Setup> {
  const s = await asked();
  const card = s.button(USERS.Mike!.id, 'pk:take');
  await s.app.handleUpdate(s.f.press(USERS.Mike!, card, card.data));
  return s;
}

describe('15:05 who picks up Ronan', () => {
  it('asks every family member who opened the bot; the lens shows the question', async () => {
    const s = await asked({ joined: ['Oleg', 'Mike', 'Grandma'] });
    for (const n of ['Mike', 'Grandma']) {
      expect(s.api.last(USERS[n]!.id)).toMatchObject({ text: 'Ronan at 4:30 – no one to pick up', buttons: ['I’ll take it', 'Share live location'] });
    }
    expect(s.api.chat(USERS.Nanny!.id)).toHaveLength(0);
    expect(s.api.chat(USERS.Oleg!.id).some((m) => m.text.includes('Ronan'))).toBe(false);
    expect(lastFrame(s)).toEqual({ kind: 'pickup', kid: 'Ronan', at: '4:30', taker: null });
    expect(s.api.last(OWNER.id)!.text).toBe('Asked Mike and Grandma: who picks up Ronan at 4:30? Waiting…');
  });

  it('first press wins: every card changes, the presser gets an ephemeral reply, the lens says Mike', async () => {
    const s = await asked();
    const grandmaCard = s.button(USERS.Grandma!.id, 'pk:take');
    const mikeCard = s.button(USERS.Mike!.id, 'pk:take');
    await s.app.handleUpdate(s.f.press(USERS.Mike!, mikeCard, mikeCard.data));
    expect(s.api.last(USERS.Mike!.id)).toMatchObject({ text: 'You’re picking up Ronan at 4:30 ✓', buttons: ['Share live location'] });
    for (const n of ['Grandma', 'Nanny']) expect(s.api.last(USERS[n]!.id)).toMatchObject({ text: 'Mike is picking up Ronan ✓', buttons: [] });
    expect(s.api.ephemerals.at(-1)!.text).toBe('You’re picking up Ronan at 4:30 ✓');
    expect(lastFrame(s)).toEqual({ kind: 'pickup', kid: 'Ronan', at: '4:30', taker: 'Mike' });
    // her own status line in Telegram (live test 23.11: she saw nothing change) turns into the answer
    expect(s.api.last(OWNER.id)!.text).toBe('Mike is picking up Ronan ✓');
    // double press: Grandma a moment later (her screen still had the button), Mike again
    await s.app.handleUpdate(s.f.press(USERS.Grandma!, grandmaCard, grandmaCard.data));
    await s.app.handleUpdate(s.f.press(USERS.Mike!, mikeCard, mikeCard.data));
    expect(s.api.ephemerals.slice(-2).map((e) => e.text)).toEqual(['Mike already took it', 'You already took it ✓']);
    expect(s.app.pickup.current!.board.takenBy!.name).toBe('Mike');
  });

  it('if Telegram refuses the ephemeral reply, the presser gets a toast', async () => {
    const s = await asked();
    const card = s.button(USERS.Nanny!.id, 'pk:take');
    s.api.fail('sendMessage', 400, 'Bad Request: ephemeral refused (fake)');
    await s.app.handleUpdate(s.f.press(USERS.Nanny!, card, card.data));
    expect(s.api.toasts.at(-1)!.text).toBe('You’re picking up Ronan at 4:30 ✓');
  });

  it('"Share live location" explains how', async () => {
    const s = await taken();
    const loc = s.button(USERS.Mike!.id, 'pk:loc');
    await s.app.handleUpdate(s.f.press(USERS.Mike!, loc, loc.data));
    expect(s.api.ephemerals.at(-1)!.text).toBe('Open 📎 → Location → Share My Live Location');
  });

  it('no family in the bot → she is told', async () => {
    const s = await asked({ joined: ['Oleg'] });
    expect(s.api.last(OWNER.id)!.text).toMatch(/^No one from the family has opened the bot yet/);
    expect(s.app.pickup.current).toBeNull();
  });

  it('widgets on but refused by Telegram (as on 23.11) → the same card on buttons', async () => {
    const s = await setup({ start: '15:05' });
    (s.app.core.config as { widgets: boolean }).widgets = true;
    (s.app.pickup as unknown as { opts: { widgetHtml: () => string } }).opts.widgetHtml = () => '<b>card</b>';
    await s.app.say('Who picks up Ronan at 4:30?');
    expect(s.api.callsOf('sendWidget')).toHaveLength(1);
    expect(s.log.some((l) => l.includes('widgets refused (Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED)'))).toBe(true);
    expect(s.api.last(USERS.Grandma!.id)!.buttons).toEqual(['I’ll take it', 'Share live location']);
  });

  it('widgets allowed → widget cards; a tap inside takes it and the approach follows', async () => {
    const s = await setup({ start: '15:05' });
    s.api.widgetsAllowed = true;
    (s.app.core.config as { widgets: boolean }).widgets = true;
    (s.app.pickup as unknown as { opts: { widgetHtml: () => string } }).opts.widgetHtml = () => '<b>card</b>';
    await s.app.say('Who picks up Ronan at 4:30?');
    expect(s.api.callsOf('sendWidget')).toHaveLength(3);
    await s.app.handleUpdate({ update_id: 900, widget_query: { id: 'w1', from: USERS.Mike!, chat_instance: 'c', type: { type: 'request' }, data: 'take' } });
    expect(s.api.callsOf('answerWidgetQuery')[0]!.params).toEqual({ widget_query_id: 'w1', data: 'ok' });
    expect(s.api.callsOf('editMessageWidgetData')).toHaveLength(3);
    expect(lastFrame(s)).toMatchObject({ kind: 'pickup', taker: 'Mike' });
    expect(s.app.approach.current?.handle.taker.name).toBe('Mike');
  });
});

describe('16:20 Mike is on his way', () => {
  function live(s: Setup, who = USERS.Mike!) {
    let id = 0;
    let started = 0;
    return {
      start: async (m: number) => {
        const p = southOf(m);
        const r = s.f.liveStart(who, p.lat, p.lon);
        id = r.messageId;
        started = Math.floor(s.clock.now() / 1000);
        await s.app.handleUpdate(r.update);
      },
      move: async (m: number) => {
        const p = southOf(m);
        await s.app.handleUpdate(s.f.liveMove(who, id, p.lat, p.lon, started));
      },
      stop: async (m: number) => {
        const p = southOf(m);
        await s.app.handleUpdate(s.f.liveStop(who, id, p.lat, p.lon, started));
      },
    };
  }

  it('location before anyone took the pickup, or from someone else, is ignored', async () => {
    const s = await asked();
    await live(s).start(2800);
    expect(lastFrame(s).kind).toBe('pickup');
    const t = await taken();
    await live(t, USERS.Grandma!).start(2800);
    expect(lastFrame(t)).toMatchObject({ kind: 'pickup', taker: 'Mike' });
  });

  it('start → "Mike to Daycare · 6 min"; moves update ETA and bar; the family sees it', async () => {
    const s = await taken();
    s.at('16:20');
    const mike = live(s);
    await mike.start(2800);
    expect(lastFrame(s)).toEqual({ kind: 'approach', who: 'Mike', place: 'Daycare', etaMin: 6, progress: 0, lost: false });
    expect(s.api.last(USERS.Grandma!.id)!.text).toBe('Mike is picking up Ronan ✓\nMike to Daycare · 6 min');
    s.at('16:23');
    await mike.move(1300);
    expect(lastFrame(s)).toMatchObject({ kind: 'approach', etaMin: 3 });
    expect((lastFrame(s) as { progress: number }).progress).toBeCloseTo(0.536, 2);
    expect(s.api.last(USERS.Nanny!.id)!.text).toBe('Mike is picking up Ronan ✓\nMike to Daycare · 3 min');
    expect(s.api.last(USERS.Mike!.id)!.text).toBe('You’re picking up Ronan at 4:30 ✓');
  });

  it('inside the radius → "Ronan is with Mike ✓" on the lens and for everyone; later presses are closed', async () => {
    const s = await taken();
    s.at('16:20');
    const mike = live(s);
    await mike.start(2800);
    s.at('16:26');
    await mike.move(40);
    expect(lastFrame(s)).toEqual({ kind: 'arrived', who: 'Mike', kid: 'Ronan', etaMin: 6, others: ['Grandma', 'Nanny'] });
    expect(s.api.last(USERS.Grandma!.id)!.text).toBe('Ronan is with Mike ✓');
    const old = { chatId: USERS.Nanny!.id, messageId: s.api.chat(USERS.Nanny!.id).at(-1)!.messageId };
    await s.app.handleUpdate(s.f.press(USERS.Nanny!, old, 'pk:take:1'));
    expect(s.api.toasts.at(-1)!.text).toBe('This is already done ✓');
    // more fixes after arrival change nothing
    const frames = s.frames.length;
    await mike.move(10);
    expect(s.frames.length).toBe(frames);
  });

  it('no fix for 5 minutes → "location lost"; a new fix brings it back', async () => {
    const s = await taken();
    s.at('16:20');
    const mike = live(s);
    await mike.start(2800);
    s.clock.advance(5 * MINUTE);
    await s.app.tick();
    expect(lastFrame(s)).toMatchObject({ lost: false });
    s.clock.advance(MINUTE);
    await s.app.tick();
    expect(lastFrame(s)).toMatchObject({ kind: 'approach', lost: true });
    expect(s.lens.state().layout.texts.at(-1)).toMatchObject({ text: 'location lost', dim: true });
    await mike.move(2000);
    expect(lastFrame(s)).toMatchObject({ kind: 'approach', lost: false });
  });

  it('Mike stops sharing → lost at once', async () => {
    const s = await taken();
    s.at('16:20');
    const mike = live(s);
    await mike.start(2800);
    s.at('16:21');
    await mike.stop(2500);
    expect(lastFrame(s)).toMatchObject({ kind: 'approach', lost: true, etaMin: 6 });
  });

  it('family list has the other recipients only', async () => {
    const s = await taken();
    expect(s.app.approach.current!.handle.others).toEqual(FAMILY.filter((n) => n !== 'Mike'));
  });
});
