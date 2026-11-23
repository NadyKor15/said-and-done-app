// The glasses app's pure parts: the contract with the server, the draw plan, SDK fields, pixels.

import { describe, expect, it } from 'vitest';
import { FakeClock } from '../server/src/core/clock.ts';
import { LensHub } from '../server/src/core/lens-hub.ts';
import { ICON_SIZE, layoutFrame } from '../server/src/core/lens.ts';
import { DIM_TEXT, deviceText, imageContainer, MAIN_TEXT, parseLensState, planDraw, sameShape, textContainer, textLevels, WAITING } from '../glasses/src/display.ts';
import { ICONS } from '../glasses/src/icons.ts';
import { ON, rasterize, rasterToRows } from '../glasses/src/raster.ts';
import { runDemoDay } from '../server/src/demo/day.ts';

describe('server → glasses contract', () => {
  it('every frame of the demo day parses on the glasses side', async () => {
    const { frames } = await runDemoDay();
    const hub = new LensHub(new FakeClock('2026-11-24T14:30:00Z'));
    for (const f of frames) {
      hub.show(f.frame, null);
      const wire = JSON.parse(JSON.stringify(hub.state()));
      const parsed = parseLensState(wire);
      expect(parsed, f.kind).not.toBeNull();
      expect(parsed!.layout.texts.map((t) => t.text)).toEqual(wire.layout.texts.map((t: { text: string }) => t.text));
    }
  });

  it('rejects anything else', () => {
    expect(parseLensState(null)).toBeNull();
    expect(parseLensState({ seq: 1, layout: { texts: [], images: [] } })).toBeNull(); // no capture container
    expect(parseLensState({ seq: 1, layout: { texts: [{ id: 1, name: 'a', x: 0, y: 0, w: 1, h: 1, text: 2, capture: true }], images: [] } })).toBeNull();
    const good = { seq: 1, layout: { texts: [{ id: 1, name: 'a', x: 0, y: 0, w: 1, h: 1, text: 'x', capture: true }], images: [{ id: 2, name: 'i', x: 0, y: 0, w: 20, h: 20, image: { kind: 'icon', icon: 'rocket' } }] } };
    expect(parseLensState(good)).toBeNull();
  });
});

describe('draw plan', () => {
  const team = (acked: number) => layoutFrame({ kind: 'team', acked, expected: 10, lines: ['Anya: silent'], tap: 'tap: remind Anya' });

  it('create first, upgrade only what changed, rebuild when containers change, nothing when equal', () => {
    expect(planDraw(null, WAITING.layout)).toEqual({ kind: 'create', layout: WAITING.layout });
    const up = planDraw(team(7), team(8));
    expect(up.kind).toBe('upgrade');
    if (up.kind !== 'upgrade') return;
    expect(up.texts.map((t) => t.text)).toEqual(['Team: 8 of 10 got it', '8/10']);
    expect(up.images.map((i) => i.image)).toEqual([{ kind: 'blocks', filled: 8, total: 10 }]);
    expect(planDraw(team(8), team(8))).toEqual({ kind: 'none' });
    expect(planDraw(team(8), layoutFrame({ kind: 'quiet', urgent: null })).kind).toBe('rebuild');
    // a swipe in the decision frame re-sends only the two option pictures that changed
    const d = (selected: number) => layoutFrame({ kind: 'decision', from: 'Oleg', summary: 's', options: ['Yes', 'No', '3%'], selected });
    const swipe = planDraw(d(1), d(2));
    expect(swipe.kind === 'upgrade' && swipe.images.map((i) => i.name)).toEqual(['option2', 'option3']);
    expect(swipe.kind === 'upgrade' && swipe.texts).toEqual([]);
  });

  it('SDK fields: capture container, dim text, borders, the check mark the G2 font can draw', () => {
    const d = layoutFrame({ kind: 'decision', from: 'Oleg', summary: 's', options: ['Yes', 'No', '3%'], selected: 2 });
    expect(textContainer(d.texts[0]!)).toEqual({
      xPosition: 115, yPosition: 31, width: 457, height: 40, borderWidth: 0, borderColor: 0, borderRadius: 0, paddingLength: 0,
      containerID: d.texts[0]!.id, containerName: 'header', content: 'Oleg is waiting', isEventCapture: 1, textColor: MAIN_TEXT,
    });
    expect(textContainer(d.texts[1]!).isEventCapture).toBe(0);
    expect(textContainer({ id: 9, name: 'b', x: 0, y: 0, w: 100, h: 40, text: 'x', border: 4, padding: 6 })).toMatchObject({ borderWidth: 4, borderColor: 15, paddingLength: 6 });
    const pickup = layoutFrame({ kind: 'pickup', kid: 'Ronan', at: '4:30', taker: 'Mike' });
    expect(textContainer(pickup.texts[1]!).content).toBe('Mike is picking up Ronan √');
    expect(deviceText('a ✓ b ✔ · → ━')).toBe('a √ b √ · → ━');
    expect(textContainer(layoutFrame({ kind: 'quiet', urgent: null }).texts[0]!)).toMatchObject({ content: 'quiet mode', textColor: 2 });
    expect(imageContainer(d.images[0]!)).toEqual({ xPosition: 26, yPosition: 22, width: 62, height: 56, containerID: d.images[0]!.id, containerName: 'icon-chat' });
  });
});

describe('pixels (raw Gray8)', () => {
  it('icons: sizes agree between server and glasses, and match the mock', () => {
    for (const [name, size] of Object.entries(ICON_SIZE)) {
      const icon = ICONS[name as keyof typeof ICONS];
      expect([icon.width, icon.height], name).toEqual([size.w, size.h]);
      expect(icon.rows).toHaveLength(size.h / 2);
      const px = rasterize({ kind: 'icon', icon: name as 'team' }, size.w, size.h);
      expect(px.length).toBe(size.w * size.h);
      const lit = px.reduce((n, v) => n + (v ? 1 : 0), 0);
      expect(lit).toBe(icon.rows.join('').split('#').length * 4 - 4);
    }
  });

  it('the 9:30 blocks: 8 full blocks and 2 low bars inside 285 x 26', () => {
    const rows = rasterToRows(rasterize({ kind: 'blocks', filled: 8, total: 10 }, 285, 26), 285);
    expect(rows).toHaveLength(26);
    const top = rows[0]!;
    expect(top.match(/#+/g)!.map((r) => r.length)).toEqual(Array(8).fill(24));
    expect(rows[25]!.match(/#+/g)!.length).toBe(10);
  });

  it('the selected "3%" is the mock’s knocked-out pixels (lens-A.html, 3 px per font pixel)', () => {
    const w = 112;
    const h = 54;
    const px = rasterize({ kind: 'option', label: '3%', selected: true }, w, h);
    // Holes of the "3% (selected)" path in docs/ui/2026-11-23-image-first-day/html/lens-A.html (box 112 x 54).
    const holes = [
      [39, 15], [42, 15], [45, 15], [48, 15], [51, 15], [48, 18], [45, 21], [48, 24], [48, 27], [51, 30], [39, 33], [51, 33], [42, 36], [45, 36], [48, 36],
      [57, 15], [60, 15], [57, 18], [60, 18], [69, 18], [66, 21], [63, 24], [63, 27], [60, 30], [57, 33], [66, 33], [69, 33], [66, 36], [69, 36],
    ];
    for (const [x, y] of holes) expect(px[y! * w + x!], `hole at ${x},${y}`).toBe(0);
    const off = px.reduce((n, v) => n + (v ? 0 : 1), 0);
    expect(off).toBe(holes.length * 9);
  });

  it('brightness "2 · softer": one main line per frame, the rest dimmer, pixels at about 60 %', () => {
    const team = layoutFrame({ kind: 'team', acked: 8, expected: 10, lines: ['Oleg took the call', 'Anya: silent'], tap: 'remind Anya' });
    const tl = textLevels(team);
    expect(tl.get(team.texts[0]!.id)).toBe(MAIN_TEXT);
    for (const t of team.texts.slice(1)) expect(tl.get(t.id), t.name).toBe(DIM_TEXT);
    // pickup: the question is dim, so the answer is the main line
    const pickup = layoutFrame({ kind: 'pickup', kid: 'Ronan', at: '4:30', taker: 'Mike' });
    const pl = textLevels(pickup);
    expect(pickup.texts[0]!.dim).toBe(true);
    expect(pl.get(pickup.texts[0]!.id)).toBe(DIM_TEXT);
    expect(pl.get(pickup.texts[1]!.id)).toBe(MAIN_TEXT);
    // a different main line means different containers: rebuild, not an upgrade that keeps old brightness
    const swapped = { ...pickup, texts: pickup.texts.map((t, i) => ({ ...t, dim: i === 1 })) };
    expect(sameShape(pickup, swapped)).toBe(false);
    expect(Math.max(...rasterize({ kind: 'icon', icon: 'car' }, 80, 56))).toBe(ON);
    expect(ON).toBeLessThan(255);
  });

  it('an unselected option is a 4 px frame with the same letters lit, centred', () => {
    const w = 110;
    const h = 54;
    const on = rasterize({ kind: 'option', label: '3%', selected: true }, w, h);
    const off = rasterize({ kind: 'option', label: '3%', selected: false }, w, h);
    const rows = rasterToRows(off, w);
    expect(rows[0]).toBe('#'.repeat(w));
    expect(rows[3]).toBe('#'.repeat(w));
    expect(rows[4]!.startsWith('####.') && rows[4]!.endsWith('.####')).toBe(true);
    // inside the frame, lit letters of one are exactly the holes of the other
    for (let y = 4; y < h - 4; y++) for (let x = 4; x < w - 4; x++) expect(off[y * w + x] === ON, `${x},${y}`).toBe(on[y * w + x] === 0);
    const letters = rows.slice(4, h - 4).map((r) => r.slice(4, w - 4)).join('');
    const firstLit = Math.min(...rows.slice(4, h - 4).map((r) => r.slice(4, w - 4).indexOf('#')).filter((i) => i >= 0)) + 4;
    const lastLit = Math.max(...rows.slice(4, h - 4).map((r) => r.slice(4, w - 4).lastIndexOf('#'))) + 4;
    expect(letters.includes('#')).toBe(true);
    expect(Math.abs(firstLit - (w - 1 - lastLit))).toBeLessThanOrEqual(1);
  });
});
