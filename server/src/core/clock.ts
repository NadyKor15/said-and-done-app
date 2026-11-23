// Time for the core. Every moment of the day reads the clock through this interface,
// so tests and `npm run demo:day` replay the whole day on a fake clock.

export interface Clock {
  /** Milliseconds since the epoch. */
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export class FakeClock implements Clock {
  private t: number;

  constructor(start: number | string | Date) {
    this.t = toMs(start);
  }

  now(): number {
    return this.t;
  }

  set(at: number | string | Date): void {
    const next = toMs(at);
    if (next < this.t) throw new Error('FakeClock cannot go back in time');
    this.t = next;
  }

  advance(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) throw new Error(`FakeClock.advance needs ms >= 0, got ${ms}`);
    this.t += ms;
  }
}

function toMs(at: number | string | Date): number {
  const ms = typeof at === 'number' ? at : new Date(at).getTime();
  if (!Number.isFinite(ms)) throw new Error(`not a time: ${String(at)}`);
  return ms;
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

export function unixSeconds(ms: number): number {
  return Math.floor(ms / 1000);
}

/** "3:05 PM" in the given zone. */
export function timeLabel(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone }).format(new Date(ms));
}

/** Minutes since local midnight in the given zone (for "quiet until 4"). */
export function localMinutes(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: 'numeric', hourCycle: 'h23', timeZone }).formatToParts(new Date(ms));
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}
