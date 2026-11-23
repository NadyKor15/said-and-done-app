// HTTP for the glasses app (Even Hub WebView: needs CORS and an app.json whitelist entry)
// and a browser preview of the Telegram widget.
//   GET  /lens/state   current frame + layout (JSON)
//   GET  /lens/stream  the same as Server-Sent Events, one event per change
//   POST /lens/tap     {"action":"click"|"up"|"down"} → the new state

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { LENS_ACTIONS, type LensAction, type LensHub, type LensState } from './core/lens-hub.ts';
import type { PickupCardState } from './pickup.ts';
import { previewHtml } from './widget-html.ts';

export interface HttpDeps {
  widgetHtml: string;
  lens: LensHub;
  /** If set, /lens/* needs header "x-lens-key" or "?key=" with this value. */
  lensKey?: string;
  /** SSE keep-alive comment interval (ms). */
  heartbeatMs?: number;
}

/** Sample states for /widget/preview?state=… (the three states of card-C plus "done"). */
export const PREVIEW_STATES: Record<string, { state: PickupCardState | null; viewer: { id: number; first_name: string } }> = {
  open: { state: { v: 1, st: 'open', kid: 'Ronan', at: '4:30', place: 'Daycare', also: 'Also sent to Mike and Nanny', t: '3:05 PM' }, viewer: { id: 2, first_name: 'Grandma' } },
  mine: { state: { v: 1, st: 'taken', kid: 'Ronan', at: '4:30', place: 'Daycare', who: 'Mike', whoId: 1, also: 'Also sent to Grandma and Nanny', t: '3:06 PM' }, viewer: { id: 1, first_name: 'Mike' } },
  taken: { state: { v: 1, st: 'taken', kid: 'Ronan', at: '4:30', place: 'Daycare', who: 'Mike', whoId: 1, also: 'Grandma · Nanny · Mike see the same', t: '3:06 PM' }, viewer: { id: 2, first_name: 'Grandma' } },
  live: { state: { v: 1, st: 'live', kid: 'Ronan', at: '4:30', place: 'Daycare', who: 'Mike', whoId: 1, eta: 6, prog: 0.73, also: 'Grandma · Nanny · Mike see the same', t: 'live · 4:20 PM' }, viewer: { id: 2, first_name: 'Grandma' } },
  done: { state: { v: 1, st: 'done', kid: 'Ronan', at: '4:30', place: 'Daycare', who: 'Mike', whoId: 1, eta: 0, prog: 1, also: 'Grandma · Nanny · Mike see the same', t: 'live · 4:26 PM' }, viewer: { id: 2, first_name: 'Grandma' } },
};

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
    if (deps.lensKey && (req.headers['x-lens-key'] ?? url.searchParams.get('key')) !== deps.lensKey) return json(res, 401, { error: 'lens key required' }, true);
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
      const action = parseTap(await readBody(req));
      if (!action) return json(res, 400, { error: 'action must be click, up or down' }, true);
      return json(res, 200, await deps.lens.act(action), true);
    }
    return json(res, 404, { error: 'not found' }, true);
  }
  if (req.method === 'GET' && path === '/health') return json(res, 200, { ok: true });
  if (req.method === 'GET' && path === '/widget/card.html') return send(res, 200, deps.widgetHtml, 'text/html; charset=utf-8');
  if (req.method === 'GET' && path === '/widget/preview') {
    const sample = PREVIEW_STATES[url.searchParams.get('state') ?? 'open'];
    if (!sample) return json(res, 400, { error: `state must be one of ${Object.keys(PREVIEW_STATES).join(', ')}` });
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
