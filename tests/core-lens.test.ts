import { describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../server/src/core/clock.ts';
import { LensHub } from '../server/src/core/lens-hub.ts';
import { checkLayout, layoutFrame, layoutToText, progressBar, type LensFrame } from '../server/src/core/lens.ts';

// The six frames of the approved mock (docs/ui/2026-11-23-image-first-day/html/lens-A.html), word for word.
const MOCK: Array<{ frame: LensFrame; texts: Array<[number, number, string]> }> = [
  {
    frame: { kind: 'team', acked: 8, expected: 10, lines: ['Oleg took the call', 'Anya: silent'], tap: 'tap: remind Anya' },
    texts: [
      [133, 35, 'Team: 8 of 10 got it'],
      [355, 95, '8/10'],
      [26, 145, 'Oleg took the call'],
      [26, 189, 'Anya: silent'],
      [26, 233, 'tap: remind Anya'],
    ],
  },
  {
    frame: { kind: 'decision', from: 'Oleg', summary: 'Jane: ship Dec 5 if 5% off', options: ['Yes', 'No', '3%'], selected: 2 },
    texts: [
      [115, 31, 'Oleg is waiting'],
      [26, 99, 'Jane: ship Dec 5 if 5% off'],
    ],
  },
  {
    frame: { kind: 'quiet', urgent: { from: 'Nanny', line: 'Daycare closes today at 4:30' } },
    texts: [
      [117, 31, 'quiet mode'],
      [27, 101, 'Nanny: URGENT'],
      [27, 142, 'Daycare closes today at 4:30'],
    ],
  },
  {
    frame: { kind: 'pickup', kid: 'Ronan', at: '4:30', taker: 'Mike' },
    texts: [
      [110, 31, 'Who picks up Ronan at 4:30?'],
      [24, 98, 'Mike is picking up Ronan ✓'],
    ],
  },
  {
    frame: { kind: 'approach', who: 'Mike', place: 'Daycare', etaMin: 6, progress: 10 / 14, lost: false },
    texts: [
      [129, 30, 'Mike to Daycare · 6 min'],
      [25, 95, '━━━━━━━━━━────'],
    ],
  },
  {
    frame: { kind: 'arrived', who: 'Mike', kid: 'Ronan', etaMin: 6, others: ['Grandma', 'Nanny'] },
    texts: [
      [129, 30, 'Ronan is with Mike ✓'],
      [25, 95, '━━━━━━━━━━━━━━ 6 min → arrived'],
      [25, 145, 'Grandma and Nanny see the same'],
    ],
  },
];

describe('lens frames = the approved mock', () => {
  for (const m of MOCK) {
    it(`${m.frame.kind}: texts and positions`, () => {
      const layout = layoutFrame(m.frame);
      expect(layout.texts.map((t) => [t.x, t.y, t.text])).toEqual(m.texts);
      expect(checkLayout(layout)).toEqual([]);
    });
  }

  it('dim header lines as in the mock (quiet mode, the pickup question)', () => {
    expect(layoutFrame(MOCK[2]!.frame).texts[0]!.dim).toBe(true);
    expect(layoutFrame(MOCK[3]!.frame).texts[0]!.dim).toBe(true);
    expect(layoutFrame(MOCK[0]!.frame).texts[0]!.dim).toBeUndefined();
  });

  it('pictures: an icon on every frame, the 9:30 blocks, the selected option knocked out', () => {
    const team = layoutFrame(MOCK[0]!.frame);
    expect(team.images.map((i) => [i.name, i.x, i.y, i.w, i.h])).toEqual([
      ['icon-team', 26, 22, 84, 54],
      ['bar', 26, 102, 285, 26],
    ]);
    expect(team.images[1]!.image).toEqual({ kind: 'blocks', filled: 8, total: 10 });
    const decision = layoutFrame(MOCK[1]!.frame);
    expect(decision.images.map((i) => [i.name, i.x, i.y, i.w, i.h, i.image])).toEqual([
      ['icon-chat', 26, 22, 62, 56, { kind: 'icon', icon: 'chat' }],
      ['option1', 26, 164, 110, 54, { kind: 'option', label: 'Yes', selected: false }],
      ['option2', 156, 164, 110, 54, { kind: 'option', label: 'No', selected: false }],
      ['option3', 286, 164, 110, 54, { kind: 'option', label: '3%', selected: true }],
    ]);
    expect(layoutToText(decision)).toEqual(['<chat> Oleg is waiting', 'Jane: ship Dec 5 if 5% off', '[Yes] [No] [▶3%◀]']);
  });

  it('every kind stays inside the G2 limits, also with long names', () => {
    const long = 'Bartholomew-Alexander';
    const frames: LensFrame[] = [
      { kind: 'idle' },
      { kind: 'confirm', title: 'Ready to send', lines: ['Team + Oleg, Anya', 'Not in bot: Max', 'tap: send'] },
      { kind: 'notice', icon: null, title: "Can't reply as you", lines: ['a', 'b'] },
      { kind: 'notice', icon: 'chat', title: `Replied to ${long} ✓`, lines: ['x'.repeat(80)] },
      { kind: 'team', acked: 0, expected: 0, lines: [], tap: null },
      { kind: 'quiet', urgent: null },
      { kind: 'pickup', kid: long, at: '4:30', taker: null },
      { kind: 'approach', who: long, place: 'Daycare', etaMin: null, progress: Number.NaN, lost: true },
      { kind: 'arrived', who: long, kid: 'Ronan', etaMin: null, others: [] },
    ];
    for (const f of frames) expect(checkLayout(layoutFrame(f)), f.kind).toEqual([]);
  });

  it('checkLayout catches broken layouts', () => {
    const bad = layoutFrame({ kind: 'idle' });
    bad.texts.push({ ...bad.texts[0]!, x: 560, capture: true });
    bad.images.push({ id: 99, name: 'big', x: 0, y: 0, w: 300, h: 10, image: { kind: 'icon', icon: 'car' } });
    expect(checkLayout(bad)).toEqual([
      'not exactly one capture container',
      'duplicate container ids',
      'line1 outside 576 x 288',
      'big image 300 x 10 outside 20-288 x 20-144',
    ]);
  });

  it('arrival: one other person "sees", two or more "see" (English agreement)', () => {
    const one = layoutFrame({ kind: 'arrived', who: 'Mike', kid: 'Ronan', etaMin: 4, others: ['Grandma'] });
    expect(one.texts.map((t) => t.text)).toContain('Grandma sees the same');
    const two = layoutFrame({ kind: 'arrived', who: 'Mike', kid: 'Ronan', etaMin: 4, others: ['Grandma', 'Nanny'] });
    expect(two.texts.map((t) => t.text)).toContain('Grandma and Nanny see the same');
  });

  it('route bar', () => {
    expect(progressBar(0)).toBe('──────────────');
    expect(progressBar(1)).toBe('━━━━━━━━━━━━━━');
    expect(progressBar(2)).toBe('━━━━━━━━━━━━━━');
  });
});

describe('LensHub', () => {
  it('show takes the lens, refresh only by the holder, act goes to the holder', async () => {
    const hub = new LensHub(new FakeClock('2026-11-24T14:30:00Z'));
    const seen: number[] = [];
    const off = hub.subscribe((s) => seen.push(s.seq));
    const a = { id: 'a', onLens: vi.fn(async () => {}) };
    const b = { id: 'b', onLens: vi.fn(async () => {}) };
    hub.show({ kind: 'quiet', urgent: null }, a);
    expect(hub.refresh('b', { kind: 'idle' })).toBe(false);
    expect(hub.state().frame.kind).toBe('quiet');
    hub.show({ kind: 'pickup', kid: 'Ronan', at: '4:30', taker: null }, b, 'tap: x');
    expect(hub.refresh('a', { kind: 'idle' })).toBe(false);
    const s = await hub.act('down');
    expect(b.onLens).toHaveBeenCalledWith('down');
    expect(a.onLens).not.toHaveBeenCalled();
    expect(s).toMatchObject({ tap: 'tap: x', at: '2026-11-24T14:30:00.000Z' });
    hub.release('a');
    expect(hub.ownerId).toBe('b');
    hub.release('b');
    expect(hub.state().frame).toEqual({ kind: 'idle' });
    off();
    hub.show({ kind: 'idle' }, null);
    expect(seen).toEqual([1, 2, 3]);
  });
});
