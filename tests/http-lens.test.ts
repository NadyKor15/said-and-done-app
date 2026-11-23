import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createHttpServer } from '../server/src/http.ts';
import { approachLines, fitLine, lensView, progressBar } from '../server/src/lens.ts';
import { PickupBoard, encodeCardState, joinNames } from '../server/src/pickup.ts';
import { loadWidgetHtml } from '../server/src/widget-html.ts';
import { changed, parseLensView, toContent, WAITING } from '../glasses/src/display.ts';

let server: Server | null = null;
afterEach(async () => {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = null;
});

async function start(onTap?: () => ReturnType<typeof lensView>) {
  const view = lensView(['Mike to Daycare · 6 min', progressBar(0.7)], 'remind');
  server = createHttpServer({ widgetHtml: loadWidgetHtml(), getLens: () => view, onTap });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

describe('HTTP for glasses and widget', () => {
  it('serves lens state with CORS and answers the preflight', async () => {
    const base = await start();
    const res = await fetch(`${base}/glasses/state`);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    const body = (await res.json()) as { lines: string[]; tap: string };
    expect(body.lines).toEqual(['Mike to Daycare · 6 min', '━━━━━━━━━━────']);
    expect(body.tap).toBe('remind');
    const pre = await fetch(`${base}/glasses/state`, { method: 'OPTIONS' });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-methods')).toContain('POST');
  });

  it('tap is 404 without an action and runs it when there is one', async () => {
    let base = await start();
    expect((await fetch(`${base}/glasses/tap`, { method: 'POST' })).status).toBe(404);
    await new Promise<void>((r) => server!.close(() => r()));
    base = await start(() => lensView(['Reminder sent to Anya ✓'], null));
    const res = await fetch(`${base}/glasses/tap`, { method: 'POST' });
    expect(((await res.json()) as { lines: string[] }).lines).toEqual(['Reminder sent to Anya ✓']);
  });

  it('serves the widget and a browser preview per state', async () => {
    const base = await start();
    expect(await (await fetch(`${base}/widget/card.html`)).text()).toBe(loadWidgetHtml());
    const live = await (await fetch(`${base}/widget/preview?state=live`)).text();
    expect(live).toContain('window.TelegramWidget=');
    expect(live).toContain('\\"st\\":\\"live\\"');
    expect((await fetch(`${base}/widget/preview?state=nope`)).status).toBe(400);
    expect((await fetch(`${base}/nothing`)).status).toBe(404);
  });
});

describe('lens lines', () => {
  it('progress bar and line width', () => {
    expect(progressBar(0)).toBe('──────────────');
    expect(progressBar(1)).toBe('━━━━━━━━━━━━━━');
    expect(progressBar(0.5, 4)).toBe('━━──');
    expect(progressBar(Number.NaN, 2)).toBe('──');
    expect(fitLine('x'.repeat(31))).toBe(`${'x'.repeat(29)}…`);
    expect(fitLine('Grandma and Nanny see the same')).toBe('Grandma and Nanny see the same');
  });

  it('approach lines for the 16:20 moment', () => {
    expect(approachLines('Mike', 'Daycare', 6, 0.5)).toEqual(['Mike to Daycare · 6 min', '━━━━━━━───────']);
    expect(approachLines('Mike', 'Daycare', 0, 1)).toEqual(['Mike is at Daycare ✓']);
  });
});

describe('glasses display helpers', () => {
  it('validates the server answer and builds container text', () => {
    expect(parseLensView({ lines: ['a', 'b'], tap: 'x', at: 't' })).toEqual({ lines: ['a', 'b'], tap: 'x', at: 't' });
    expect(parseLensView({ lines: [1] })).toBeNull();
    expect(parseLensView(null)).toBeNull();
    expect(toContent(WAITING)).toBe('Said & Done\nConnecting…');
    expect([...toContent({ lines: ['y'.repeat(1500)], tap: null, at: '' })]).toHaveLength(1000);
    expect(changed(null, WAITING)).toBe(true);
    expect(changed(WAITING, { ...WAITING, at: 'later' })).toBe(false);
  });
});

describe('pickup board', () => {
  const people = [
    { userId: 11, name: 'Grandma' },
    { userId: 12, name: 'Mike' },
    { userId: 13, name: 'Nanny' },
  ];

  it('names lists in English', () => {
    expect(joinNames([])).toBe('');
    expect(joinNames(['Mike'])).toBe('Mike');
    expect(joinNames(['Grandma', 'Mike', 'Nanny'])).toBe('Grandma, Mike and Nanny');
  });

  it('first take wins and the state stays under 1024 bytes', () => {
    const b = new PickupBoard({ kid: 'Ronan', at: '4:30', place: 'Daycare', recipients: people });
    expect(b.take(people[1]!)).toMatchObject({ ok: true });
    expect(b.take(people[2]!)).toMatchObject({ ok: false, by: { name: 'Mike' }, again: false });
    expect(b.take(people[1]!)).toMatchObject({ ok: false, again: true });
    const live = b.stateFor(people[0]!, '4:20 PM', { eta: 6, prog: 1.4 });
    expect(live).toMatchObject({ st: 'live', prog: 1, t: 'live · 4:20 PM' });
    expect(Buffer.byteLength(encodeCardState(live))).toBeLessThan(1024);
    expect(() => encodeCardState({ ...live, also: 'я'.repeat(600) })).toThrow(/limit 1024/);
  });
});
