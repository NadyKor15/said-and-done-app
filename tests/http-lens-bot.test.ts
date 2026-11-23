import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../server/src/core/clock.ts';
import { SaidAndDone } from '../server/src/core/day.ts';
import { LensHub } from '../server/src/core/lens-hub.ts';
import { RulePlanner } from '../server/src/core/planner.ts';
import { Roster } from '../server/src/core/roster.ts';
import { demoConfig, demoPeople, OWNER, PHRASE_930 } from '../server/src/demo/day.ts';
import { createHttpServer, parseTap } from '../server/src/http.ts';
import { poll } from '../server/src/poller.ts';
import { loadWidgetHtml } from '../server/src/widget-html.ts';
import { FakeBotApi, update } from './fake-bot-api.ts';

let server: Server | null = null;
let fake: FakeBotApi | null = null;
afterEach(async () => {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = null;
  await fake?.stop();
  fake = null;
});

async function start(lens: LensHub, lensKey?: string) {
  server = createHttpServer({ widgetHtml: loadWidgetHtml(), lens, lensKey, heartbeatMs: 50 });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

describe('HTTP for the glasses', () => {
  it('/lens/state: frame + layout with CORS; the preflight allows POST', async () => {
    const lens = new LensHub(new FakeClock('2026-11-24T21:20:00Z'));
    lens.show({ kind: 'approach', who: 'Mike', place: 'Daycare', etaMin: 6, progress: 0.7, lost: false }, null);
    const base = await start(lens);
    const res = await fetch(`${base}/lens/state`);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    const body = (await res.json()) as { seq: number; frame: { kind: string }; layout: { texts: Array<{ text: string }> } };
    expect(body.seq).toBe(1);
    expect(body.layout.texts.map((t) => t.text)).toEqual(['Mike to Daycare · 6 min', '━━━━━━━━━━────']);
    const pre = await fetch(`${base}/lens/tap`, { method: 'OPTIONS' });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-methods')).toContain('POST');
  });

  it('/lens/tap passes click/up/down to the moment holding the lens', async () => {
    const lens = new LensHub(new FakeClock('2026-11-24T18:10:00Z'));
    const got: string[] = [];
    lens.show({ kind: 'idle' }, { id: 't', onLens: async (a) => void got.push(a) });
    const base = await start(lens);
    for (const body of ['{"action":"down"}', '{"action":"up"}', '']) expect((await fetch(`${base}/lens/tap`, { method: 'POST', body })).status).toBe(200);
    expect(got).toEqual(['down', 'up', 'click']);
    expect((await fetch(`${base}/lens/tap`, { method: 'POST', body: '{"action":"kill"}' })).status).toBe(400);
    expect(parseTap('not json')).toBeNull();
  });

  it('/lens/stream sends the current frame, then every change', async () => {
    const lens = new LensHub(new FakeClock('2026-11-24T20:05:00Z'));
    const base = await start(lens);
    const ctrl = new AbortController();
    const res = await fetch(`${base}/lens/stream`, { signal: ctrl.signal });
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let text = '';
    const until = async (pred: () => boolean) => {
      while (!pred()) text += dec.decode((await reader.read()).value);
    };
    await until(() => text.includes('event: frame'));
    lens.show({ kind: 'pickup', kid: 'Ronan', at: '4:30', taker: 'Mike' }, null);
    await until(() => text.includes('Mike is picking up Ronan'));
    await until(() => text.includes(': keep-alive'));
    ctrl.abort();
    const events = text.split('\n\n').filter((e) => e.startsWith('id:'));
    expect(events.map((e) => e.split('\n')[0])).toEqual(['id: 0', 'id: 1']);
  });

  it('with a lens key, /lens/* needs it; the widget preview stays as it was', async () => {
    const lens = new LensHub(new FakeClock('2026-11-24T20:05:00Z'));
    const base = await start(lens, 'k3y');
    expect((await fetch(`${base}/lens/state`)).status).toBe(401);
    expect((await fetch(`${base}/lens/state?key=k3y`)).status).toBe(200);
    expect((await fetch(`${base}/lens/state`, { headers: { 'x-lens-key': 'k3y' } })).status).toBe(200);
    expect(await (await fetch(`${base}/widget/card.html`)).text()).toBe(loadWidgetHtml());
    expect((await fetch(`${base}/widget/preview?state=live`)).status).toBe(200);
    expect((await fetch(`${base}/widget/preview?state=nope`)).status).toBe(400);
    expect((await fetch(`${base}/nothing`)).status).toBe(404);
  });
});

describe('one long-polling loop feeds the day (fake Bot API over HTTP on 127.0.0.1)', () => {
  it('a phrase arrives through getUpdates → the preview is sent → the lens asks to confirm', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    const clock = new FakeClock('2026-11-24T14:30:00Z');
    const lens = new LensHub(clock);
    const log: string[] = [];
    const app = new SaidAndDone({ api, clock, planner: new RulePlanner(), roster: new Roster(demoPeople()), lens, config: demoConfig(), log: (l) => log.push(l) });
    fake.push(update(1, { message: { message_id: 1, date: 1, chat: { id: OWNER.id, type: 'private' }, from: OWNER, text: PHRASE_930 } }));
    fake.push(update(1, { message: { message_id: 1, date: 1, chat: { id: OWNER.id, type: 'private' }, from: OWNER, text: PHRASE_930 } }));
    const res = await poll(api, {
      allowedUpdates: ['message', 'callback_query', 'business_message'],
      skipPending: false,
      untilIdle: true,
      timeoutSec: 0,
      onUpdate: (u) => app.handleUpdate(u),
    });
    expect(res.handled).toBe(2);
    expect(fake.callsOf('sendMessage')).toHaveLength(1); // the repeated update was skipped
    expect(fake.callsOf('sendMessage')[0]!.params.text).toMatch(/^Ready to send:/);
    expect(lens.state().frame.kind).toBe('confirm');
    expect(log.some((l) => l.includes('repeated, skipped'))).toBe(true);
  });
});
