// Replays a logged lens journal through this branch's LensHub.
//
// On 26 Nov the server's lens frames were logged from /lens/stream, one LensState per line
// ({seq, at, tap, frame, layout}). This script reads such a journal, checks every logged layout
// against today's layoutFrame (byte for byte, as JSON), and feeds each frame to LensHub.show().
// With --serve the lens is served on 127.0.0.1 through the same server/src/http.ts as the bot
// (/lens/state, /lens/stream, /lens/tap), so the glasses app in the Even Hub simulator draws the
// replayed frames. No bot, no Telegram, no vault: only the lens.
//
// Journal lines: a LensState as JSON, optionally prefixed by a time and a space
// ("18:40:02.114Z {...}", the format of the 26 Nov logs). Blank lines and lines starting with "#"
// are skipped. Example: examples/lens-journal.sample.jsonl (made-up frames).
//
// npm run replay:lens -- <journal> [--seq 3..7] [--speed 17 | --step 350] [--serve [--port 8787]]
//   --seq A..B   only frames with seq A to B (one number = one frame)
//   --speed N    play the logged gaps N times faster (default 1); --step MS: a fixed gap instead
//   --serve      serve the lens for the glasses app; SAID_DONE_LENS_KEY, if set, is required on /lens/*
// Without --serve each frame is printed as text (layoutToText). Exit code 1 if a layout differs.

import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { systemClock } from '../server/src/core/clock.ts';
import { LensHub, type LensState } from '../server/src/core/lens-hub.ts';
import { layoutFrame, layoutToText, type LensFrame, type LensLayout } from '../server/src/core/lens.ts';
import { createHttpServer } from '../server/src/http.ts';

export interface JournalEntry {
  seq: number;
  at: string;
  tap: string | null;
  frame: LensFrame;
  /** The layout the server sent at the time (absent = not logged). */
  layout?: LensLayout;
}

export function parseJournal(text: string): JournalEntry[] {
  const out: JournalEntry[] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const json = line.startsWith('{') ? line : line.slice(line.indexOf(' ') + 1);
    let e: JournalEntry;
    try {
      e = JSON.parse(json) as JournalEntry;
    } catch {
      throw new Error(`journal line ${i + 1}: not JSON`);
    }
    if (!Number.isInteger(e.seq) || typeof e.at !== 'string' || Number.isNaN(Date.parse(e.at)) || !e.frame || typeof e.frame.kind !== 'string') {
      throw new Error(`journal line ${i + 1}: needs seq, at (ISO time) and frame.kind`);
    }
    out.push({ seq: e.seq, at: e.at, tap: e.tap ?? null, frame: e.frame, ...(e.layout ? { layout: e.layout } : {}) });
  });
  return out;
}

export interface LayoutCheck {
  frames: number;
  logged: number;
  identical: number;
  differ: number[];
}

/** Compares each logged layout with what today's layoutFrame draws for the same frame. */
export function checkJournal(entries: JournalEntry[]): LayoutCheck {
  const c: LayoutCheck = { frames: entries.length, logged: 0, identical: 0, differ: [] };
  for (const e of entries) {
    if (!e.layout) continue;
    c.logged += 1;
    if (JSON.stringify(layoutFrame(e.frame)) === JSON.stringify(e.layout)) c.identical += 1;
    else c.differ.push(e.seq);
  }
  return c;
}

export function selectSeq(entries: JournalEntry[], range: string | undefined): JournalEntry[] {
  if (!range) return entries;
  const m = /^(\d+)(?:\.\.(\d+))?$/.exec(range);
  if (!m) throw new Error(`--seq wants N or A..B, got "${range}"`);
  const from = Number(m[1]);
  const to = m[2] === undefined ? from : Number(m[2]);
  return entries.filter((e) => e.seq >= from && e.seq <= to);
}

export interface ReplayOptions {
  /** Gap multiplier: 17 = 17 times faster than logged. Default 1. */
  speed?: number;
  /** Fixed gap between frames in ms (overrides the logged gaps). */
  stepMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onFrame?: (state: LensState, entry: JournalEntry) => void;
}

/** Shows each journal frame on the lens in order, waiting the logged gaps (scaled). */
export async function replay(entries: JournalEntry[], lens: LensHub, opts: ReplayOptions = {}): Promise<LensState[]> {
  const speed = opts.speed ?? 1;
  if (!(speed > 0)) throw new Error('speed must be > 0');
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const shown: LensState[] = [];
  let prev: number | null = null;
  for (const e of entries) {
    const t = Date.parse(e.at);
    if (prev !== null) {
      const gap = opts.stepMs ?? Math.max(0, t - prev) / speed;
      if (gap > 0) await sleep(gap);
    }
    prev = t;
    lens.show(e.frame, null, e.tap);
    const s = lens.state();
    shown.push(s);
    opts.onFrame?.(s, e);
  }
  return shown;
}

/** The lens on 127.0.0.1 for the glasses app (same handler as the bot's server). */
export async function serveLens(lens: LensHub, port: number, lensKey?: string): Promise<Server> {
  const server = createHttpServer({ widgetHtml: '', lens, ...(lensKey ? { lensKey } : {}) });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  return server;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      seq: { type: 'string' },
      speed: { type: 'string', default: '1' },
      step: { type: 'string' },
      serve: { type: 'boolean', default: false },
      port: { type: 'string', default: '8787' },
      hold: { type: 'string', default: '3' },
    },
  });
  const file = positionals[0];
  if (!file) throw new Error('usage: replay-lens-journal.ts <journal> [--seq A..B] [--speed N | --step MS] [--serve [--port P]]');
  const all = parseJournal(readFileSync(file, 'utf8'));
  const check = checkJournal(all);
  console.log(`journal frames ${check.frames}, with a logged layout ${check.logged}, identical to today's layoutFrame ${check.identical}, differ ${check.differ.length}${check.differ.length ? ` (seq ${check.differ.join(', ')})` : ''}`);
  const entries = selectSeq(all, values.seq);
  if (!entries.length) throw new Error('no frames to replay');

  const lens = new LensHub(systemClock);
  let server: Server | null = null;
  if (values.serve) {
    const key = process.env.SAID_DONE_LENS_KEY || undefined;
    server = await serveLens(lens, Number(values.port), key);
    console.log(`lens on http://127.0.0.1:${values.port} (/lens/state, /lens/stream, /lens/tap)${key ? ', lens key on' : ''}; start in ${values.hold} s`);
    await new Promise((r) => setTimeout(r, Number(values.hold) * 1000));
  }
  await replay(entries, lens, {
    speed: Number(values.speed),
    ...(values.step !== undefined ? { stepMs: Number(values.step) } : {}),
    onFrame: (s, e) => console.log(`${new Date().toISOString()} journal seq ${e.seq} (${e.at}) → lens seq ${s.seq} ${s.frame.kind}: ${layoutToText(s.layout).join(' | ')}`),
  });
  if (server) {
    console.log('replay done; the last frame stays on the lens, Ctrl+C to stop');
    process.once('SIGINT', () => {
      server!.closeAllConnections();
      server!.close();
    });
  }
  if (check.differ.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(2);
  });
}
