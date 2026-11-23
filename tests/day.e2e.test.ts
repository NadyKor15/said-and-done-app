// The whole approved day end to end: the same script as `npm run demo:day`.

import { beforeAll, describe, expect, it } from 'vitest';
import { runDemoDay, TEAM_CHAT, USERS, CLIENT, OWNER, PHRASE_930, OLEG_1310, NANNY_1502 } from '../server/src/demo/day.ts';
import { checkLayout, layoutFrame } from '../server/src/core/lens.ts';

type Result = Awaited<ReturnType<typeof runDemoDay>>;

describe('demo day, 9:30 → 16:26', () => {
  let frames: Result['frames'];
  let demo: Result['demo'];
  let api: Result['demo']['api'];
  beforeAll(async () => {
    ({ frames, demo } = await runDemoDay());
    api = demo.api;
  });

  it('frames come in the order of the day', () => {
    const kinds = frames.map((f) => f.kind).filter((k, i, a) => k !== a[i - 1]);
    expect(kinds).toEqual(['confirm', 'team', 'decision', 'notice', 'quiet', 'pickup', 'approach', 'arrived']);
    for (const f of frames) expect(checkLayout(layoutFrame(f.frame))).toEqual([]);
  });

  it('key frames read exactly like the approved lens mock', () => {
    const find = (kind: string, pred: (lines: string[]) => boolean) => frames.find((f) => f.kind === kind && pred(f.lines));
    expect(find('team', (l) => l.includes('Anya: silent'))!.lines).toEqual(['<team> Team: 8 of 10 got it', '[████████▁▁] 8/10', 'Oleg took the call', 'Anya: silent', 'tap: remind Anya']);
    expect(find('decision', (l) => l.at(-1) === '[Yes] [No] [▶3%◀]')!.lines).toEqual(['<chat> Oleg is waiting', 'Jane: ship Dec 5 if 5% off', '[Yes] [No] [▶3%◀]']);
    expect(find('quiet', (l) => l.length === 3)!.lines).toEqual(['<bell> quiet mode', 'Nanny: URGENT', 'Daycare closes today at 4:30']);
    expect(find('pickup', (l) => l.at(-1)!.endsWith('✓'))!.lines).toEqual(['<boy> Who picks up Ronan at 4:30?', 'Mike is picking up Ronan ✓']);
    expect(find('approach', () => true)!.lines).toEqual(['<car> Mike to Daycare · 6 min', '──────────────']);
    expect(frames.at(-1)!.lines).toEqual(['<car> Ronan is with Mike ✓', '━━━━━━━━━━━━━━ 6 min → arrived', 'Grandma and Nanny see the same']);
    expect(frames.at(-1)!.time).toBe('4:26 PM');
  });

  it('Telegram ends the day in the right state', () => {
    expect(api.last(TEAM_CHAT)!.text).toMatch(/✓ 8 of 10 got it$/);
    expect(api.chat(USERS.Oleg!.id).some((m) => m.text.endsWith('✓ You took it'))).toBe(true);
    expect(api.last(USERS.Anya!.id)!.text).toMatch(/^Reminder from Nadya:/);
    expect(api.chat(USERS.Vera!.id).some((m) => m.text.includes('Courier'))).toBe(false);
    const asHer = api.callsOf('sendMessage').filter((c) => c.params.business_connection_id);
    expect(asHer.map((c) => [c.params.chat_id, c.params.text])).toEqual([
      [USERS.Oleg!.id, 'Offer Jane 3% off for Dec 5.'],
      [CLIENT.id, "I'm in a meeting and will reply a bit later. If it's urgent, start your message with URGENT."],
    ]);
    expect(api.last(USERS.Grandma!.id)!.text).toBe('Ronan is with Mike ✓');
    expect(api.last(USERS.Nanny!.id)!.text).toBe('Ronan is with Mike ✓');
    expect(api.ephemerals.some((e) => e.text === 'Mike already took it')).toBe(true);
    expect(api.chat(OWNER.id).some((m) => m.text === 'Quiet mode on until 4:00 PM. People who write get one short reply from you; urgent messages still reach the glasses.')).toBe(true);
    // her own pickup status line (live test 23.11: she saw nothing in Telegram) ends with the arrival
    expect(api.chat(OWNER.id).at(-1)!.text).toBe('Ronan is with Mike ✓');
  });

  it('no message text in the logs', () => {
    const all = demo.log.join('\n');
    for (const text of [PHRASE_930, OLEG_1310, NANNY_1502]) {
      for (const piece of text.split(/[.,:?]/).map((p) => p.trim()).filter((p) => p.length > 8)) expect(all).not.toContain(piece);
    }
    expect(demo.log.length).toBeGreaterThan(40);
  });
});
