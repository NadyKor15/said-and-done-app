// Lane CT2511-SDCODE: her voice from the glasses mic → POST /lens/audio → speech to text → the
// same `say` as Telegram. Loopback/tailnet only, a lens key always, audio on disk only while read.

import { existsSync, readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../server/src/core/clock.ts';
import { LensHub } from '../server/src/core/lens-hub.ts';
import { checkLayout, layoutFrame } from '../server/src/core/lens.ts';
import { PHRASE_930 } from '../server/src/demo/day.ts';
import { createHttpServer, isLoopbackOrTailnet, type HttpDeps } from '../server/src/http.ts';
import { IDLE_DROP_MS, LensAudio, MAX_SECONDS } from '../server/src/lens-audio.ts';
import { createPcmStt, PCM_BYTES_PER_SECOND, pcmToWav } from '../server/src/stt-local.ts';
import { loadWidgetHtml } from '../server/src/widget-html.ts';
import { audioUrl, concatBytes, micAction, parseLensState, pcmBytes } from '../glasses/src/display.ts';
import { lastFrame, OWNER, setup } from './helpers.ts';

const KEY = 'k'.repeat(43);
const pcm = (seconds: number, value = 7) => new Uint8Array(Math.round(seconds * PCM_BYTES_PER_SECOND)).fill(value);

function fakeStt(reply: string | Error = 'Oleg, call Jane about the shipment') {
  const got: Uint8Array[] = [];
  return {
    got,
    async fromPcm(p: Uint8Array) {
      got.push(p);
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
}

function audioFor(lens: LensHub, opts: { stt?: ReturnType<typeof fakeStt>; say?: (t: string) => Promise<string> } = {}) {
  const log: string[] = [];
  const timers: Array<() => void> = [];
  const said: string[] = [];
  const stt = opts.stt ?? fakeStt();
  const audio = new LensAudio({
    lens,
    clock: new FakeClock('2026-11-25T14:30:00Z'),
    stt,
    say: opts.say ?? (async (t) => (said.push(t), 'assign')),
    log: (l) => log.push(l),
    later: (_ms, fn) => void timers.push(fn),
  });
  return { audio, log, timers, said, stt };
}

describe('LensAudio: chunks → "Listening…" → text → say', () => {
  it('shows Listening… with seconds, sends the whole PCM to speech to text once, says the text, logs no words', async () => {
    const lens = new LensHub(new FakeClock('2026-11-25T14:30:00Z'));
    const a = audioFor(lens);
    expect((await a.audio.chunk({ session: 'abcdef', seq: 0, end: false, via: 'hold', pcm: new Uint8Array(0) })).status).toBe(202);
    expect(lens.state().frame).toEqual({ kind: 'listening', phase: 'rec', seconds: 0, hint: 'release to send' });
    expect(lens.state().layout.texts.map((t) => t.text)).toEqual(['Listening…', 'recording · 0 s', 'release to send']);
    expect(checkLayout(lens.state().layout)).toEqual([]);
    await a.audio.chunk({ session: 'abcdef', seq: 1, end: false, via: null, pcm: pcm(1.2, 1) });
    expect(lens.state().frame).toMatchObject({ phase: 'rec', seconds: 1 });
    const done = await a.audio.chunk({ session: 'abcdef', seq: 2, end: true, via: null, pcm: pcm(0.8, 2) });
    expect(done).toEqual({ status: 200, body: { ok: true, seconds: 2, text: 'Oleg, call Jane about the shipment', moment: 'assign' } });
    expect(a.stt.got).toHaveLength(1);
    expect(a.stt.got[0]!.length).toBe(2 * PCM_BYTES_PER_SECOND);
    expect(a.stt.got[0]![0]).toBe(1);
    expect(a.stt.got[0]!.at(-1)).toBe(2);
    expect(a.said).toEqual(['Oleg, call Jane about the shipment']);
    expect(a.log).toEqual(['audio from glasses: 3 chunks, 20 events, 2.0 s → text 34 chars → assign (stt 0.0 s, end → moment 0.0 s)']);
    expect(a.log.join()).not.toMatch(/Oleg|Jane/);
    expect(a.audio.recording).toBe(false);
  });

  it('retry of a chunk is ignored, a gap is refused, a chunk of an unknown recording is refused', async () => {
    const a = audioFor(new LensHub(new FakeClock(0)));
    await a.audio.chunk({ session: 'abcdef', seq: 0, end: false, via: null, pcm: pcm(0.5) });
    expect((await a.audio.chunk({ session: 'abcdef', seq: 0, end: false, via: null, pcm: pcm(0.5) })).status).toBe(200);
    expect((await a.audio.chunk({ session: 'abcdef', seq: 2, end: false, via: null, pcm: pcm(0.5) })).status).toBe(409);
    expect((await a.audio.chunk({ session: 'zzzzzz', seq: 1, end: false, via: null, pcm: pcm(0.5) })).status).toBe(409);
    const done = await a.audio.chunk({ session: 'abcdef', seq: 1, end: true, via: null, pcm: pcm(0.5) });
    expect(done.body).toMatchObject({ ok: true, seconds: 1 });
  });

  it('too short, nothing recognized or a failed recognizer: the covered frame and its taps come back', async () => {
    for (const [stt, len, status] of [[fakeStt(), 0.1, 422], [fakeStt(''), 1, 422], [fakeStt(new Error('parakeet down\nstack')), 1, 500]] as const) {
      const lens = new LensHub(new FakeClock(0));
      const taps: string[] = [];
      lens.show({ kind: 'team', acked: 1, expected: 2, lines: ['Anya: silent'], tap: 'tap: remind Anya' }, { id: 'assign', onLens: async (x) => void taps.push(x) }, 'tap: remind Anya');
      const a = audioFor(lens, { stt });
      await a.audio.chunk({ session: 'abcdef', seq: 0, end: false, via: 'tap', pcm: new Uint8Array(0) });
      await lens.act('click');
      expect(taps).toEqual([]); // no one gets taps while listening
      const r = await a.audio.chunk({ session: 'abcdef', seq: 1, end: true, via: null, pcm: pcm(len) });
      expect(r.status).toBe(status);
      expect(lens.state().frame.kind).toBe('team');
      expect(lens.state().tap).toBe('tap: remind Anya');
      await lens.act('click');
      expect(taps).toEqual(['click']);
      expect(a.said).toEqual([]);
      expect(a.log.join()).not.toContain('stack');
    }
  });

  it('a recording without its end is dropped after the idle time and the lens comes back', async () => {
    const lens = new LensHub(new FakeClock(0));
    const a = audioFor(lens);
    await a.audio.chunk({ session: 'abcdef', seq: 0, end: false, via: 'hold', pcm: pcm(1) });
    expect(lens.interrupted).toBe(true);
    a.timers.at(-1)!();
    expect(lens.interrupted).toBe(false);
    expect(lens.state().frame.kind).toBe('idle');
    expect(a.audio.recording).toBe(false);
    expect(a.log.at(-1)).toContain(`no end in ${IDLE_DROP_MS / 1000} s, dropped`);
  });

  it(`stops at ${MAX_SECONDS} s: later audio is dropped and the app is told the recording is full`, async () => {
    const a = audioFor(new LensHub(new FakeClock(0)));
    await a.audio.chunk({ session: 'abcdef', seq: 0, end: false, via: null, pcm: new Uint8Array(0) });
    for (let i = 1; i <= 4; i++) await a.audio.chunk({ session: 'abcdef', seq: i, end: false, via: null, pcm: pcm(8) });
    const r = await a.audio.chunk({ session: 'abcdef', seq: 5, end: false, via: null, pcm: pcm(1) });
    expect(r.body).toMatchObject({ full: true, seconds: MAX_SECONDS });
    await a.audio.chunk({ session: 'abcdef', seq: 6, end: true, via: null, pcm: pcm(1) });
    expect(a.stt.got[0]!.length).toBe(MAX_SECONDS * PCM_BYTES_PER_SECOND);
  });

  it('a moment that changes the lens wins; without a lens change the covered frame comes back', async () => {
    const s = await setup();
    const a = audioFor(s.lens, { say: (t) => s.app.say(t) });
    await a.audio.chunk({ session: 'abcdef', seq: 0, end: false, via: 'hold', pcm: new Uint8Array(0) });
    await a.audio.chunk({ session: 'abcdef', seq: 1, end: true, via: null, pcm: pcm(2) });
    expect(lastFrame(s)).toMatchObject({ kind: 'confirm', title: 'Ready to send', lines: ['Oleg', 'tap: send'] });
    await s.lens.act('click'); // her tap now sends, as with a typed phrase
    expect(lastFrame(s)).toMatchObject({ kind: 'notice', title: 'Sent ✓ · Oleg' });
  });
});

describe('speech to text for the glasses PCM', () => {
  it('writes a 16 kHz mono 16-bit WAV, private, only while the recognizer reads it (also on errors)', async () => {
    let seen = '';
    const stt = createPcmStt({
      run: async (file) => {
        seen = file;
        const wav = readFileSync(file);
        expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
        expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
        expect(wav.readUInt16LE(22)).toBe(1); // mono
        expect(wav.readUInt32LE(24)).toBe(16_000);
        expect(wav.readUInt16LE(34)).toBe(16);
        expect(wav.readUInt32LE(40)).toBe(64_000);
        expect(wav.length).toBe(44 + 64_000);
        return '  Quiet mode until 4 \n';
      },
    });
    await expect(stt.fromPcm(pcm(2))).resolves.toBe('Quiet mode until 4');
    expect(existsSync(seen)).toBe(false);
    const failing = createPcmStt({
      run: async (file) => {
        seen = file;
        throw new Error('boom');
      },
    });
    await expect(failing.fromPcm(pcm(1))).rejects.toThrow('boom');
    expect(seen).not.toBe('');
    expect(existsSync(seen)).toBe(false);
    expect(pcmToWav(new Uint8Array(0)).length).toBe(44);
  });

  // Opt-in: the real `stt-local` on a WAV fixture made by macOS `say` (Studio only).
  it.skipIf(!process.env.SDCODE_REAL_STT)('real stt-local reads the PCM of a spoken phrase', async () => {
    const raw = readFileSync(process.env.SDCODE_REAL_STT!); // raw s16le 16 kHz mono
    const text = await createPcmStt().fromPcm(raw);
    expect(text.toLowerCase()).toContain('quiet');
  });
});

describe('POST /lens/audio over HTTP', () => {
  let server: Server | null = null;
  afterEach(async () => {
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    server = null;
  });

  async function start(deps: Partial<HttpDeps> & { lens: LensHub }) {
    server = createHttpServer({ widgetHtml: loadWidgetHtml(), heartbeatMs: 50, ...deps });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  const post = (url: string, body: Uint8Array, key?: string) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...(key ? { 'x-lens-key': key } : {}) }, body: Buffer.from(body) });

  it('with the key: chunks → 202, end → 200 with the text and the moment; the lens shows the plan', async () => {
    const s = await setup();
    const a = audioFor(s.lens, { say: (t) => s.app.say(t), stt: fakeStt(PHRASE_930) });
    const base = await start({ lens: s.lens, lensKey: KEY, audio: a.audio });
    const r0 = await post(audioUrl(base, 'g1abcdef', 0, { via: 'hold' }), new Uint8Array(0), KEY);
    expect(r0.status).toBe(202);
    const st = parseLensState(await (await fetch(`${base}/lens/state`, { headers: { 'x-lens-key': KEY } })).json());
    expect(st!.kind).toBe('listening');
    expect((await post(audioUrl(base, 'g1abcdef', 1), pcm(1), KEY)).status).toBe(202);
    const r2 = await post(audioUrl(base, 'g1abcdef', 2, { end: true }), pcm(1), KEY);
    expect(r2.status).toBe(200);
    expect(await r2.json()).toEqual({ ok: true, seconds: 2, text: PHRASE_930, moment: 'assign' });
    expect(lastFrame(s)).toEqual({ kind: 'confirm', title: 'Ready to send', lines: ['Team + Oleg, Anya', 'tap: send'] });
    expect(s.api.last(OWNER.id)!.text).toMatch(/^Ready to send:/);
  });

  it('refusals: no key / a made-up key → 401 (never 200); no lens key on the server → 403; voice off → 404; not loopback or tailnet → 403', async () => {
    const lens = new LensHub(new FakeClock(0));
    const a = audioFor(lens);
    let base = await start({ lens, lensKey: KEY, audio: a.audio });
    expect((await post(audioUrl(base, 'abcdef', 0), pcm(0.5))).status).toBe(401);
    expect((await post(audioUrl(base, 'abcdef', 0), pcm(0.5), 'x'.repeat(43))).status).toBe(401);
    expect((await post(`${audioUrl(base, 'abcdef', 0)}&key=${'y'.repeat(43)}`, pcm(0.5))).status).toBe(401);
    expect((await fetch(`${base}/lens/state`)).status).toBe(401);
    expect(a.stt.got).toHaveLength(0);
    expect(lens.interrupted).toBe(false); // nothing reached the recorder
    // must-light: the right key on the same request shape gets through
    expect((await post(audioUrl(base, 'abcdef', 0), pcm(0.5), KEY)).status).toBe(202);
    expect((await post(audioUrl(base, 'abc', 0), pcm(0.5), KEY)).status).toBe(400);
    expect((await post(audioUrl(base, 'abcdef', 1), new Uint8Array(3), KEY)).status).toBe(400);
    expect((await post(audioUrl(base, 'abcdef', 1), pcm(9), KEY)).status).toBe(413);
    await new Promise<void>((r) => server!.close(() => r()));

    base = await start({ lens, audio: a.audio });
    expect((await post(audioUrl(base, 'abcdef', 0), pcm(0.5))).status).toBe(403);
    await new Promise<void>((r) => server!.close(() => r()));

    base = await start({ lens, lensKey: KEY });
    expect((await post(audioUrl(base, 'abcdef', 0), pcm(0.5), KEY)).status).toBe(404);
    await new Promise<void>((r) => server!.close(() => r()));

    base = await start({ lens, lensKey: KEY, audio: a.audio, allowPeer: () => false });
    expect((await post(audioUrl(base, 'abcdef', 0), pcm(0.5), KEY)).status).toBe(403);
    expect((await fetch(`${base}/lens/state`, { headers: { 'x-lens-key': KEY } })).status).toBe(403);
  });

  it('peers: loopback and Tailscale ranges only', () => {
    for (const ok of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '100.64.0.1', '100.101.2.3', '100.127.255.254', '::ffff:100.100.1.1', 'fd7a:115c:a1e0::1']) expect(isLoopbackOrTailnet(ok), ok).toBe(true);
    for (const no of [undefined, '', '192.168.1.5', '10.0.0.2', '100.63.255.255', '100.128.0.1', '8.8.8.8', 'fe80::1', '2001:db8::1']) expect(isLoopbackOrTailnet(no), String(no)).toBe(false);
  });
});

describe('glasses side of the voice', () => {
  it('touch → mic: long press starts and release sends; a tap starts only on idle; any tap stops a recording', () => {
    expect(micAction('long_press', false, 'team')).toBe('start-hold');
    expect(micAction('long_press', true, 'listening')).toBe('pass');
    expect(micAction('long_press_release', true, 'listening')).toBe('stop');
    expect(micAction('long_press_release', false, 'team')).toBe('pass');
    expect(micAction('click', false, 'idle')).toBe('start-tap');
    expect(micAction('click', false, 'team')).toBe('pass'); // a tap there reminds / sends as before
    expect(micAction('click', false, null)).toBe('pass');
    expect(micAction('click', true, 'listening')).toBe('stop');
  });

  it('chunk URLs, joined PCM, PCM as the host may send it, the frame kind from the server', () => {
    expect(audioUrl('http://100.1.2.3:8787', 'g1', 0, { via: 'hold' })).toBe('http://100.1.2.3:8787/lens/audio?session=g1&seq=0&via=hold');
    expect(audioUrl('http://x', 'g1', 5, { end: true })).toBe('http://x/lens/audio?session=g1&seq=5&end=1');
    expect([...concatBytes([new Uint8Array([1, 2]), new Uint8Array([]), new Uint8Array([3])])]).toEqual([1, 2, 3]);
    expect([...pcmBytes(new Uint8Array([4, 5]))]).toEqual([4, 5]);
    expect([...pcmBytes([6, 7])]).toEqual([6, 7]);
    expect([...pcmBytes(Buffer.from([8, 9]).toString('base64'))]).toEqual([8, 9]);
    expect(pcmBytes(null).length).toBe(0);
    const hub = new LensHub(new FakeClock(0));
    expect(parseLensState(JSON.parse(JSON.stringify(hub.state())))!.kind).toBe('idle');
    hub.interrupt({ kind: 'listening', phase: 'heard', seconds: 3.4, hint: null });
    expect(parseLensState(JSON.parse(JSON.stringify(hub.state())))!.layout.texts.map((t) => t.text)).toEqual(['Heard ✓', 'heard · 3 s', 'sorting it out…']);
    expect(checkLayout(layoutFrame({ kind: 'listening', phase: 'rec', seconds: 29, hint: 'tap to send' }))).toEqual([]);
  });

  it('LensHub: updates under a passing frame are kept for resume; a new show cancels resume', () => {
    const hub = new LensHub(new FakeClock(0));
    const owner = { id: 'assign', onLens: async () => {} };
    hub.show({ kind: 'team', acked: 0, expected: 2, lines: [], tap: null }, owner);
    hub.interrupt({ kind: 'listening', phase: 'rec', seconds: 0, hint: null });
    expect(hub.refresh('assign', { kind: 'team', acked: 1, expected: 2, lines: [], tap: null })).toBe(true);
    expect(hub.state().frame.kind).toBe('listening');
    expect(hub.refresh('other', { kind: 'idle' })).toBe(false);
    hub.resume();
    expect(hub.state().frame).toMatchObject({ kind: 'team', acked: 1 });
    expect(hub.ownerId).toBe('assign');
    hub.interrupt({ kind: 'listening', phase: 'rec', seconds: 0, hint: null });
    hub.show({ kind: 'quiet', urgent: null }, null);
    hub.resume();
    expect(hub.state().frame.kind).toBe('quiet');
  });
});
