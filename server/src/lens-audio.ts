// Her voice from the glasses mic. The glasses app streams PCM (16 kHz, mono, s16le) in chunks to
// POST /lens/audio; the lens shows "Listening…" while they come; the last chunk (end=1) goes to
// speech to text and then to the same `say` as her typed or voice-note words in Telegram.
// Audio is kept in memory only; on disk only as a temp WAV while the recognizer reads it.
// The log gets sizes, durations and the moment, never the words.

import type { Clock } from './core/clock.ts';
import type { LensHub } from './core/lens-hub.ts';
import { PCM_BYTES_PER_SECOND, type PcmToText } from './stt-local.ts';

/** One phrase is at most this long; later audio is dropped and the app is told to stop. */
export const MAX_SECONDS = 30;
/** Shorter than this is a slip of the finger, not a phrase. */
export const MIN_SECONDS = 0.3;
/** A recording without a new chunk for this long is dropped and the lens comes back. */
export const IDLE_DROP_MS = 10_000;
/** The SDK sends 100 ms of audio per audioEvent. */
const EVENT_BYTES = PCM_BYTES_PER_SECOND / 10;

export interface AudioChunk {
  session: string;
  seq: number;
  end: boolean;
  /** How she started it, for the hint on the lens: hold (long press) or tap. */
  via: 'hold' | 'tap' | null;
  pcm: Uint8Array;
}

export type AudioReply =
  | { status: 200 | 202; body: { ok: true; seconds: number; full: boolean } }
  | { status: 200; body: { ok: true; seconds: number; text: string; moment: string } }
  | { status: 409 | 422 | 500; body: { ok: false; error: string } };

export interface LensAudioDeps {
  lens: LensHub;
  clock: Clock;
  stt: PcmToText;
  /** Her words → the moment that took them (SaidAndDone.say). */
  say: (text: string) => Promise<string>;
  log: (line: string) => void;
  /** Timer for dropping an abandoned recording (tests pass their own). */
  later?: (ms: number, fn: () => void) => void;
}

interface Session {
  id: string;
  nextSeq: number;
  chunks: Uint8Array[];
  bytes: number;
  requests: number;
  via: 'hold' | 'tap' | null;
  shownSecond: number;
  lastAt: number;
  busy: boolean;
}

const defaultLater = (ms: number, fn: () => void) => {
  const t = setTimeout(fn, ms);
  t.unref?.();
};

export class LensAudio {
  private readonly deps: LensAudioDeps;
  private session: Session | null = null;

  constructor(deps: LensAudioDeps) {
    this.deps = deps;
  }

  get recording(): boolean {
    return this.session !== null;
  }

  async chunk(c: AudioChunk): Promise<AudioReply> {
    const { lens, log } = this.deps;
    let s = this.session;
    if (c.seq === 0 && (!s || s.id !== c.session)) {
      if (s) log(`audio from glasses: recording ${s.id.slice(0, 6)} replaced by a new one, dropped`);
      s = this.session = { id: c.session, nextSeq: 0, chunks: [], bytes: 0, requests: 0, via: c.via, shownSecond: -1, lastAt: 0, busy: false };
    }
    if (!s || s.id !== c.session) return { status: 409, body: { ok: false, error: 'no such recording (start with seq=0)' } };
    if (s.busy) return { status: 409, body: { ok: false, error: 'recording already finished' } };
    if (c.seq < s.nextSeq) return { status: 200, body: { ok: true, seconds: s.bytes / PCM_BYTES_PER_SECOND, full: this.full(s) } }; // a retry
    if (c.seq > s.nextSeq) return { status: 409, body: { ok: false, error: `chunk ${c.seq} out of order, expected ${s.nextSeq}` } };
    s.nextSeq += 1;
    s.requests += 1;
    s.lastAt = this.deps.clock.now();
    const room = MAX_SECONDS * PCM_BYTES_PER_SECOND - s.bytes;
    if (room > 0 && c.pcm.length) {
      const take = c.pcm.length > room ? c.pcm.subarray(0, room - (room % 2)) : c.pcm;
      s.chunks.push(take);
      s.bytes += take.length;
    }
    const seconds = s.bytes / PCM_BYTES_PER_SECOND;
    if (!c.end) {
      const whole = Math.floor(seconds);
      if (whole !== s.shownSecond) {
        s.shownSecond = whole;
        lens.interrupt({ kind: 'listening', phase: 'rec', seconds: whole, hint: s.via === 'tap' ? 'tap to send' : s.via === 'hold' ? 'release to send' : null });
      }
      this.dropIfIdle(s);
      return { status: 202, body: { ok: true, seconds, full: this.full(s) } };
    }
    return this.finish(s);
  }

  private full(s: Session): boolean {
    return s.bytes >= MAX_SECONDS * PCM_BYTES_PER_SECOND;
  }

  private dropIfIdle(s: Session): void {
    const later = this.deps.later ?? defaultLater;
    const at = s.lastAt;
    later(IDLE_DROP_MS, () => {
      if (this.session !== s || s.busy || s.lastAt !== at) return;
      this.session = null;
      this.deps.lens.resume();
      this.deps.log(`audio from glasses: ${s.requests} chunks, ${(s.bytes / PCM_BYTES_PER_SECOND).toFixed(1)} s, no end in ${IDLE_DROP_MS / 1000} s, dropped`);
    });
  }

  private async finish(s: Session): Promise<AudioReply> {
    const { lens, log, clock, stt, say } = this.deps;
    s.busy = true;
    const seconds = s.bytes / PCM_BYTES_PER_SECOND;
    const head = `audio from glasses: ${s.requests} chunks, ${Math.round(s.bytes / EVENT_BYTES)} events, ${seconds.toFixed(1)} s`;
    const done = () => {
      if (this.session === s) this.session = null;
    };
    if (seconds < MIN_SECONDS) {
      done();
      lens.resume();
      log(`${head}, too short, ignored`);
      return { status: 422, body: { ok: false, error: 'too short' } };
    }
    lens.interrupt({ kind: 'listening', phase: 'heard', seconds, hint: null });
    const pcm = Buffer.concat(s.chunks);
    s.chunks = [];
    const t0 = clock.now();
    let text: string;
    try {
      text = (await stt.fromPcm(pcm)).trim();
    } catch (err) {
      done();
      lens.resume();
      log(`${head}, speech to text failed (${err instanceof Error ? err.message.split('\n')[0] : 'error'})`);
      return { status: 500, body: { ok: false, error: 'speech to text failed' } };
    }
    const sttMs = clock.now() - t0;
    if (!text) {
      done();
      lens.resume();
      log(`${head} → nothing recognized (stt ${(sttMs / 1000).toFixed(1)} s)`);
      return { status: 422, body: { ok: false, error: 'nothing recognized' } };
    }
    try {
      const moment = await say(text);
      log(`${head} → text ${[...text].length} chars → ${moment} (stt ${(sttMs / 1000).toFixed(1)} s, end → moment ${((clock.now() - t0) / 1000).toFixed(1)} s)`);
      return { status: 200, body: { ok: true, seconds, text, moment } };
    } finally {
      done();
      if (lens.interrupted) lens.resume();
    }
  }
}
