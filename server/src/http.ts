// HTTP for the glasses app (Even Hub WebView: needs CORS and an app.json whitelist entry)
// and a browser preview of the Telegram widget.
//   GET  /lens/state   current frame + layout (JSON)
//   GET  /lens/stream  the same as Server-Sent Events, one event per change
//   POST /lens/tap     {"action":"click"|"up"|"down"[, "source":"glasses_r"|"ring"|"glasses_l"|"unspecified"]} → the new state
//   POST /lens/audio   ?session=<id>&seq=<n>[&end=1][&via=hold|tap], body = raw PCM 16 kHz mono s16le
//                      (needs a lens key; see lens-audio.ts)
// /lens/* answers only loopback and tailnet peers: a tap or a phrase there can act as her.

import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { LENS_ACTIONS, type LensAction, type LensHub, type LensState } from './core/lens-hub.ts';
import { demoPreviewNames } from './demo/day.ts';
import type { LensAudio } from './lens-audio.ts';
import { joinNames, type PickupCardState } from './pickup.ts';
import { previewHtml } from './widget-html.ts';

export interface HttpDeps {
  widgetHtml: string;
  lens: LensHub;
  /** If set, /lens/* needs header "x-lens-key" or "?key=" with this value. /lens/audio needs it always. */
  lensKey?: string;
  /** Voice from the glasses; unset = POST /lens/audio answers 404. */
  audio?: LensAudio;
  /** Names for /widget/preview (from the config); unset = the sample day's. */
  preview?: PreviewNames;
  /** Who may call /lens/*; default: loopback and tailnet addresses. */
  allowPeer?: (address: string | undefined) => boolean;
  /** SSE keep-alive comment interval (ms). */
  heartbeatMs?: number;
  /** Log line per lens tap with its input source (the action and source only). */
  log?: (line: string) => void;
}

export interface PreviewNames {
  kid: string;
  place: string;
  /** Family names; the first one takes the pickup in the samples. At least 1. */
  family: string[];
}

/** Sample day for the preview when no config is given: the people of server/src/demo/day.ts. */
export const SAMPLE_PREVIEW: PreviewNames = demoPreviewNames();

type PreviewState = { state: PickupCardState | null; viewer: { id: number; first_name: string } };

/** Sample states for /widget/preview?state=… (the three states of card-C plus "done"). */
export function previewStates(names: PreviewNames = SAMPLE_PREVIEW): Record<string, PreviewState> {
  const [taker = 'Someone', ...rest] = names.family;
  const viewer = { id: 2, first_name: rest[0] ?? 'Family' };
  const others = (exclude: string) => names.family.filter((n) => n !== exclude);
  const everyone = `${[...rest, taker].join(' · ')} ${rest.length === 0 ? 'sees' : 'see'} the same`;
  const base = { v: 1 as const, kid: names.kid, at: '4:30', place: names.place };
  const took = { who: taker, whoId: 1 };
  return {
    open: { state: { ...base, st: 'open', also: `Also sent to ${joinNames(others(viewer.first_name))}`, t: '3:05 PM' }, viewer },
    mine: { state: { ...base, ...took, st: 'taken', also: `Also sent to ${joinNames(rest)}`, t: '3:06 PM' }, viewer: { id: 1, first_name: taker } },
    taken: { state: { ...base, ...took, st: 'taken', also: everyone, t: '3:06 PM' }, viewer },
    live: { state: { ...base, ...took, st: 'live', eta: 6, prog: 0.73, also: everyone, t: 'live · 4:20 PM' }, viewer },
    done: { state: { ...base, ...took, st: 'done', eta: 0, prog: 1, also: everyone, t: 'live · 4:26 PM' }, viewer },
  };
}

export const PREVIEW_STATES = previewStates();

/** 127.0.0.0/8, ::1, Tailscale's 100.64.0.0/10 and fd7a:115c:a1e0::/48 (also IPv4-mapped). */
export function isLoopbackOrTailnet(address: string | undefined): boolean {
  if (!address) return false;
  const a = address.toLowerCase().replace(/^::ffff:/, '');
  if (a === '::1') return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (v4) {
    const [o1, o2] = [Number(v4[1]), Number(v4[2])];
    return o1 === 127 || (o1 === 100 && o2 >= 64 && o2 <= 127);
  }
  return /^fd7a:115c:a1e0:/.test(a);
}

function sameKey(given: unknown, expected: string): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** One recording chunk at most this big (8 s of PCM); a phrase comes in many of them. */
export const MAX_AUDIO_CHUNK = 8 * 32_000;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-lens-key',
  'access-control-max-age': '86400',
};

const MAX_BODY = 1024;

function send(res: ServerResponse, status: number, body: string, type: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...extra });
  res.end(body);
}

function json(res: ServerResponse, status: number, value: unknown, cors = false): void {
  send(res, status, JSON.stringify(value), 'application/json; charset=utf-8', cors ? CORS : {});
}

async function readBytes(req: IncomingMessage, limit: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw Object.assign(new Error('body too large'), { status: 413 });
    parts.push(chunk as Buffer);
  }
  return Buffer.concat(parts);
}

async function readBody(req: IncomingMessage): Promise<string> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY) throw new Error('body too large');
  }
  return body;
}

export function parseTap(body: string): LensAction | null {
  if (!body.trim()) return 'click';
  try {
    const action = (JSON.parse(body) as { action?: unknown }).action;
    return LENS_ACTIONS.includes(action as LensAction) ? (action as LensAction) : null;
  } catch {
    return null;
  }
}

export const TAP_SOURCES = ['glasses_r', 'ring', 'glasses_l', 'unspecified'] as const;
export type TapSource = (typeof TAP_SOURCES)[number];

/** Where the tap came from (the glasses app sends the SDK eventSource); missing or unknown → unspecified. */
export function parseTapSource(body: string): TapSource {
  try {
    const source = (JSON.parse(body) as { source?: unknown }).source;
    return TAP_SOURCES.includes(source as TapSource) ? (source as TapSource) : 'unspecified';
  } catch {
    return 'unspecified';
  }
}

function sse(res: ServerResponse, state: LensState): void {
  res.write(`id: ${state.seq}\nevent: frame\ndata: ${JSON.stringify(state)}\n\n`);
}

export async function handle(req: IncomingMessage, res: ServerResponse, deps: HttpDeps): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname;
  if (path.startsWith('/lens/')) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS);
      res.end();
      return;
    }
    if (!(deps.allowPeer ?? isLoopbackOrTailnet)(req.socket.remoteAddress)) return json(res, 403, { error: 'loopback or tailnet only' }, true);
    const key = req.headers['x-lens-key'] ?? url.searchParams.get('key');
    if (deps.lensKey && !sameKey(key, deps.lensKey)) return json(res, 401, { error: 'lens key required' }, true);
    if (path === '/lens/audio') {
      if (req.method !== 'POST') return json(res, 405, { error: 'POST only' }, true);
      if (!deps.audio) return json(res, 404, { error: 'voice from the glasses is off' }, true);
      if (!deps.lensKey) return json(res, 403, { error: 'voice from the glasses needs a lens key' }, true);
      const session = url.searchParams.get('session') ?? '';
      const seq = Number(url.searchParams.get('seq'));
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(session) || !Number.isInteger(seq) || seq < 0) return json(res, 400, { error: 'session (6-64 chars) and seq >= 0 are required' }, true);
      let pcm: Buffer;
      try {
        pcm = await readBytes(req, MAX_AUDIO_CHUNK);
      } catch {
        return json(res, 413, { error: `a chunk is at most ${MAX_AUDIO_CHUNK} bytes` }, true);
      }
      if (pcm.length % 2) return json(res, 400, { error: 'PCM s16le needs an even number of bytes' }, true);
      const v = url.searchParams.get('via');
      const reply = await deps.audio.chunk({ session, seq, end: url.searchParams.get('end') === '1', via: v === 'hold' || v === 'tap' ? v : null, pcm });
      return json(res, reply.status, reply.body, true);
    }
    if (req.method === 'GET' && path === '/lens/state') return json(res, 200, deps.lens.state(), true);
    if (req.method === 'GET' && path === '/lens/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', ...CORS });
      sse(res, deps.lens.state());
      const off = deps.lens.subscribe((s) => sse(res, s));
      const beat = setInterval(() => res.write(': keep-alive\n\n'), deps.heartbeatMs ?? 15_000);
      req.on('close', () => {
        off();
        clearInterval(beat);
      });
      return;
    }
    if (req.method === 'POST' && path === '/lens/tap') {
      const body = await readBody(req);
      const action = parseTap(body);
      if (!action) return json(res, 400, { error: 'action must be click, up or down' }, true);
      deps.log?.(`lens tap: ${action} (source ${parseTapSource(body)})`);
      return json(res, 200, await deps.lens.act(action), true);
    }
    return json(res, 404, { error: 'not found' }, true);
  }
  if (req.method === 'GET' && path === '/health') return json(res, 200, { ok: true });
  if (req.method === 'GET' && path === '/widget/card.html') return send(res, 200, deps.widgetHtml, 'text/html; charset=utf-8');
  if (req.method === 'GET' && path === '/widget/preview') {
    const states = deps.preview ? previewStates(deps.preview) : PREVIEW_STATES;
    const sample = states[url.searchParams.get('state') ?? 'open'];
    if (!sample) return json(res, 400, { error: `state must be one of ${Object.keys(states).join(', ')}` });
    return send(res, 200, previewHtml(deps.widgetHtml, sample.state, sample.viewer), 'text/html; charset=utf-8');
  }
  return json(res, 404, { error: 'not found' });
}

export function createHttpServer(deps: HttpDeps): Server {
  return createServer((req, res) => {
    handle(req, res, deps).catch((err: unknown) => {
      if (!res.headersSent) json(res, 500, { error: err instanceof Error ? err.message : 'error' });
      else res.end();
    });
  });
}
