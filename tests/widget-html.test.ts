// The widget HTML itself: Telegram's size limits, the widget profile (what apps strip),
// and the card drawn for each state by running its script against a tiny fake DOM.

import { runInNewContext } from 'node:vm';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { loadWidgetHtml, widgetSize, previewHtml } from '../server/src/widget-html.ts';
import { PREVIEW_STATES } from '../server/src/http.ts';
import type { PickupCardState } from '../server/src/pickup.ts';

const html = loadWidgetHtml();

describe('widget size and profile', () => {
  it('fits 32768 bytes and 4096 after zlib level 9, with margin', () => {
    const s = widgetSize(html);
    expect(s.bytes).toBeLessThanOrEqual(32_768);
    expect(s.compressed).toBeLessThanOrEqual(4_096 - 96);
    expect(s.compressed).toBe(deflateSync(Buffer.from(html), { level: 9 }).length);
    expect(s.ok).toBe(true);
  });

  it('uses nothing the widget profile removes', () => {
    const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    expect(css).not.toMatch(/\bzoom\s*:/); // not in profile 1 (card-C.html used it)
    expect(css).not.toMatch(/\d(vh|svh|dvh|lvh)\b/);
    expect(css).not.toMatch(/@font-face|@import|clip-path|position:\s*sticky|text-shadow|overflow:\s*(auto|scroll)|:has\(|oklch|color-mix/);
    expect(css).not.toMatch(/font-family:[^;}]*(-apple-system|SF Pro|Helvetica|Arial)/);
    expect(html).not.toMatch(/<(input|select|textarea|iframe|img|link|meta name|template|form)\b/);
    expect(html).not.toMatch(/<(clipPath|mask|pattern|marker|foreignObject|animate|image)\b/);
    expect(html).not.toMatch(/(src|href)="https?:/);
    expect(html).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|location\.|history\./);
    expect(html).not.toContain('\u0000');
  });
});

// ---- run the widget script with a fake TelegramWidget and DOM ----

type El = { id: string; textContent: string; style: Record<string, string>; listeners: Record<string, Array<() => void>>; addEventListener: (t: string, f: () => void) => void };

function mount(chatData: PickupCardState | null, viewerId: number | null, answer: (data: string) => Promise<{ result: string | null }> = async () => ({ result: null })) {
  const els = new Map<string, El>();
  const el = (id: string): El => {
    if (!els.has(id)) {
      const e: El = { id, textContent: '', style: {}, listeners: {}, addEventListener: (t, f) => (e.listeners[t] ??= []).push(f) };
      els.set(id, e);
    }
    return els.get(id)!;
  };
  const events: Record<string, () => void> = {};
  const requests: string[] = [];
  const W = {
    chatData: chatData ? JSON.stringify(chatData) : null,
    viewer: viewerId ? { id: viewerId, first_name: 'Viewer' } : null,
    onEvent: (t: string, f: () => void) => (events[t] = f),
    request: (d: string) => {
      requests.push(d);
      return answer(d);
    },
  };
  const script = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));
  runInNewContext(script, { window: { TelegramWidget: W }, document: { getElementById: el } });
  const visible = (id: string) => el(id).style.display !== 'none';
  const click = () => el('b').listeners.click!.forEach((f) => f());
  return { el, visible, W, events, requests, click };
}

const S = PREVIEW_STATES;

describe('widget card states', () => {
  it('open: nobody yet, "I’ll take it"', () => {
    const w = mount(S.open!.state, 2);
    expect(w.el('t').textContent).toBe('Ronan at 4:30 – no one to pick up');
    expect(w.visible('k')).toBe(false);
    expect(w.el('s').textContent).toBe('Daycare pickup · today');
    expect(w.el('b').textContent).toBe('I’ll take it');
    expect(w.visible('q')).toBe(true);
    expect(w.el('a').textContent).toBe('Also sent to Mike and Nanny');
    expect(w.visible('e')).toBe(false);
  });

  it('taken, seen by someone else: "Mike is picking up Ronan ✓", no button', () => {
    const w = mount(S.taken!.state, 2);
    expect(w.el('t').textContent).toBe('Mike is picking up Ronan');
    expect(w.visible('k')).toBe(true);
    expect(w.visible('b')).toBe(false);
    expect(w.el('n').textContent).toBe('Mike');
  });

  it('taken, seen by the one who took it: "You’re picking up", share location', () => {
    const w = mount(S.mine!.state, 1);
    expect(w.el('t').textContent).toBe('You’re picking up Ronan at 4:30');
    expect(w.el('b').textContent).toBe('Share live location');
  });

  it('live: ETA and progress marker', () => {
    const w = mount(S.live!.state, 2);
    expect(w.el('t').textContent).toBe('Mike is picking up Ronan');
    expect(w.el('el').textContent).toBe('At daycare in');
    expect(w.el('ev').textContent).toBe('6 min');
    expect(w.visible('M')).toBe(true);
    expect(w.el('M').style.left).toBe('61.5%');
    expect(w.el('tm').textContent).toBe('live · 4:20 PM');
  });

  it('done: "Ronan is with Mike"', () => {
    const w = mount(S.done!.state, 2);
    expect(w.el('t').textContent).toBe('Ronan is with Mike');
    expect(w.visible('b')).toBe(false);
    expect(w.visible('M')).toBe(false); // no moving marker once there
    expect(w.el('bt').style.width).toBe('61.0%'); // the whole route is travelled
  });

  it('no state (browser or cleared): draws the open card', () => {
    const w = mount(null, null);
    expect(w.el('t').textContent).toBe('Ronan at 4:30 – no one to pick up');
  });

  it('redraws when the bot changes chat_data', () => {
    const w = mount(S.open!.state, 2);
    w.W.chatData = JSON.stringify(S.taken!.state);
    w.events.chatDataChanged!();
    expect(w.el('t').textContent).toBe('Mike is picking up Ronan');
  });

  it('a tap sends "take" when open and shows who was first', async () => {
    const w = mount(S.open!.state, 2, async () => ({ result: 'taken:Nanny' }));
    w.click();
    expect(w.requests).toEqual(['take']);
    await new Promise((r) => setTimeout(r, 0));
    expect(w.el('x').textContent).toBe('Nanny already took it');
  });

  it('a tap sends "loc" on your own card and shows the hint', async () => {
    const w = mount(S.mine!.state, 1, async () => ({ result: 'hint:Open 📎 → Location' }));
    w.click();
    expect(w.requests).toEqual(['loc']);
    await new Promise((r) => setTimeout(r, 0));
    expect(w.el('x').textContent).toBe('Open 📎 → Location');
  });

  it('a failed request says so', async () => {
    const w = mount(S.open!.state, 2, async () => Promise.reject(Object.assign(new Error('x'), { code: 'TIMEOUT' })));
    w.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(w.el('x').textContent).toBe('No answer yet, try again');
  });

  it('browser preview injects a stand-in TelegramWidget before the widget script', () => {
    const p = previewHtml(html, S.live!.state, S.live!.viewer);
    expect(p.indexOf('window.TelegramWidget=')).toBeLessThan(p.indexOf('var W = window.TelegramWidget'));
    expect(p).toContain(':root{--u:1px}');
  });
});
