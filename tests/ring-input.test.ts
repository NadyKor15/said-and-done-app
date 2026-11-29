// Touch input on the glasses app: the R1 ring (SDK sysEvent eventSource = RING) gives the same
// actions as the glasses touchpad, unknown sources are ignored, and the server logs the source.

import { describe, expect, it } from 'vitest';
import { FakeClock } from '../server/src/core/clock.ts';
import { LensHub } from '../server/src/core/lens-hub.ts';
import { createHttpServer, parseTapSource } from '../server/src/http.ts';
import { inputSource, OS_EVENT, tapBody, touchOf } from '../glasses/src/display.ts';

// PB EventSourceType values (the SDK enum: 0 none, 1 right temple, 2 ring, 3 left temple).
const R = 1;
const RING = 2;
const L = 3;

const sys = (eventType: number | undefined, eventSource?: unknown) => ({ sysEvent: { eventType, eventSource } });

describe('touch source', () => {
  it('reads numbers, PB names and short names', () => {
    expect(inputSource(RING)).toBe('ring');
    expect(inputSource('TOUCH_EVENT_FROM_RING')).toBe('ring');
    expect(inputSource('RING')).toBe('ring');
    expect(inputSource(R)).toBe('glasses_r');
    expect(inputSource('GLASSES_L')).toBe('glasses_l');
    expect(inputSource(L)).toBe('glasses_l');
    expect(inputSource(undefined)).toBe('unspecified');
    expect(inputSource(0)).toBe('unspecified');
  });

  it('an unknown source is not guessed', () => {
    for (const raw of [4, 7, -1, 'RING_2', 'touchpad', {}, true]) expect(inputSource(raw), String(raw)).toBeNull();
  });
});

describe('the R1 ring does what the glasses touchpad does', () => {
  const cases: [string, number | undefined, string][] = [
    ['tap (eventType dropped as zero)', undefined, 'click'],
    ['tap', OS_EVENT.CLICK, 'click'],
    ['swipe up', OS_EVENT.SCROLL_TOP, 'up'],
    ['swipe down', OS_EVENT.SCROLL_BOTTOM, 'down'],
    ['long press', OS_EVENT.LONG_PRESS, 'long_press'],
    ['release', OS_EVENT.LONG_PRESS_RELEASE, 'long_press_release'],
    ['double tap', OS_EVENT.DOUBLE_CLICK, 'double_click'],
  ];
  for (const [name, type, input] of cases) {
    it(name, () => {
      expect(touchOf(sys(type, RING))).toEqual({ input, source: 'ring' });
      expect(touchOf(sys(type, 'TOUCH_EVENT_FROM_RING'))).toEqual({ input, source: 'ring' });
      for (const [src, label] of [[R, 'glasses_r'], [L, 'glasses_l'], [undefined, 'unspecified']] as const) {
        expect(touchOf(sys(type, src))).toEqual({ input, source: label });
      }
    });
  }

  it('text events (no source field) keep working as before', () => {
    expect(touchOf({ textEvent: { eventType: OS_EVENT.SCROLL_BOTTOM } })).toEqual({ input: 'down', source: 'unspecified' });
    expect(touchOf({ textEvent: {} })).toEqual({ input: 'click', source: 'unspecified' });
  });

  it('a touch from an unknown source is ignored', () => {
    for (const type of [undefined, OS_EVENT.SCROLL_TOP, OS_EVENT.SCROLL_BOTTOM, OS_EVENT.LONG_PRESS, OS_EVENT.DOUBLE_CLICK]) {
      expect(touchOf(sys(type, 9))).toEqual({ ignored: 'unknown source' });
      expect(touchOf(sys(type, 'NOSE'))).toEqual({ ignored: 'unknown source' });
    }
  });

  it('exit still closes, from any source; non-touch events are nothing', () => {
    expect(touchOf(sys(OS_EVENT.SYSTEM_EXIT, 9))).toEqual({ input: 'exit', source: 'unspecified' });
    expect(touchOf(sys(OS_EVENT.ABNORMAL_EXIT, RING))).toEqual({ input: 'exit', source: 'ring' });
    expect(touchOf(sys(8, RING))).toBeNull(); // IMU report
    expect(touchOf(sys(4, RING))).toBeNull(); // foreground enter
    expect(touchOf({})).toBeNull();
  });
});

describe('the server logs where a tap came from', () => {
  it('parses the source; missing or unknown → unspecified', () => {
    expect(parseTapSource(tapBody('down', 'ring'))).toBe('ring');
    expect(parseTapSource('{"action":"up"}')).toBe('unspecified');
    expect(parseTapSource('{"action":"up","source":"nose"}')).toBe('unspecified');
    expect(parseTapSource('')).toBe('unspecified');
  });

  it('a ring swipe and tap reach the moment like touchpad ones, with a log line each', async () => {
    const lens = new LensHub(new FakeClock('2026-11-24T18:10:00Z'));
    const got: string[] = [];
    const lines: string[] = [];
    lens.show({ kind: 'idle' }, { id: 't', onLens: async (a) => void got.push(a) });
    const server = createHttpServer({ widgetHtml: '<html></html>', lens, log: (l) => lines.push(l), allowPeer: () => true });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const { port } = server.address() as { port: number };
    try {
      for (const [action, source] of [['down', 'ring'], ['click', 'ring'], ['down', 'glasses_r']] as const) {
        const res = await fetch(`http://127.0.0.1:${port}/lens/tap`, { method: 'POST', body: tapBody(action, source) });
        expect(res.status).toBe(200);
      }
    } finally {
      await new Promise<void>((ok) => server.close(() => ok()));
    }
    expect(got).toEqual(['down', 'click', 'down']);
    expect(lines).toEqual(['lens tap: down (source ring)', 'lens tap: click (source ring)', 'lens tap: down (source glasses_r)']);
  });
});
