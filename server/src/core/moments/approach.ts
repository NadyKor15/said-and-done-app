// 16:20 · Mike is on his way. Whoever took the pickup shares live location with the bot
// (the first point is `message.location`, each move is `edited_message`). The lens shows
// "Mike to Daycare · 6 min" with a route bar; inside the radius "Ronan is with Mike ✓" and the
// family sees the same. No fix for `lostAfterMin` → "location lost".

import type { TgUpdate } from '../../telegram.ts';
import { Approach } from '../../geo.ts';
import type { Core } from '../context.ts';
import { MINUTE } from '../clock.ts';
import { approachLine, type LensFrame } from '../lens.ts';
import type { LensAction, LensOwner } from '../lens-hub.ts';
import type { Person } from '../roster.ts';

/** What the pickup moment hands over once someone took it. */
export interface PickupHandle {
  taker: Person;
  kid: string;
  /** Other recipients, for "Grandma and Nanny see the same". */
  others: string[];
  /** Updates what everyone except the taker sees: text for button cards, numbers for widget cards. */
  tellFamily(text: string, live: { eta: number; prog: number }): Promise<void>;
  close(): void;
}

export interface LocationFix {
  userId: number | null;
  /** unix seconds of the reading (date or edit_date) */
  at: number;
  lat: number;
  lon: number;
  live: boolean;
  edited: boolean;
}

export function locationFix(update: TgUpdate): LocationFix | null {
  const msg = update.message ?? update.edited_message;
  if (!msg?.location || msg.chat.type !== 'private') return null;
  return {
    userId: msg.from?.id ?? null,
    at: msg.edit_date ?? msg.date,
    lat: msg.location.latitude,
    lon: msg.location.longitude,
    live: msg.location.live_period != null,
    edited: Boolean(update.edited_message),
  };
}

interface Job {
  handle: PickupHandle;
  approach: Approach;
  firstEta: number | null;
  shownEta: number | null;
  progress: number;
  lastFixAt: number | null;
  lost: boolean;
  arrived: boolean;
}

export class ApproachMoment implements LensOwner {
  readonly id = 'approach';
  private readonly core: Core;
  private job: Job | null = null;

  constructor(core: Core) {
    this.core = core;
  }

  get current(): Readonly<Job> | null {
    return this.job;
  }

  expect(handle: PickupHandle): void {
    const { lat, lon, radiusM } = this.core.config.daycare;
    this.job = { handle, approach: new Approach({ lat, lon }, { arriveRadiusM: radiusM }), firstEta: null, shownEta: null, progress: 0, lastFixAt: null, lost: false, arrived: false };
  }

  private frame(job: Job): LensFrame {
    if (job.arrived) {
      return { kind: 'arrived', who: job.handle.taker.name, kid: job.handle.kid, etaMin: job.firstEta, others: job.handle.others };
    }
    return { kind: 'approach', who: job.handle.taker.name, place: this.core.config.daycare.name, etaMin: job.shownEta, progress: job.progress, lost: job.lost };
  }

  /** Returns what happened, or null if the fix is not for the current pickup. */
  async onFix(fix: LocationFix): Promise<'start' | 'update' | 'arrived' | 'stopped' | null> {
    const job = this.job;
    if (!job || job.arrived || fix.userId == null || fix.userId !== job.handle.taker.telegramId) return null;
    const { lens, clock } = this.core;
    const first = job.lastFixAt === null;
    if (fix.edited && !fix.live) {
      // Live sharing stopped (or the point was replaced by a static one).
      job.lost = true;
      lens.refresh(this.id, this.frame(job));
      this.core.log('approach: live location stopped');
      return 'stopped';
    }
    job.lastFixAt = clock.now();
    job.lost = false;
    const reading = job.approach.update({ lat: fix.lat, lon: fix.lon }, fix.at);
    const who = job.handle.taker.name;
    if (reading.arrived) {
      job.arrived = true;
      job.progress = 1;
      lens.show(this.frame(job), this);
      await job.handle.tellFamily(`${job.handle.kid} is with ${who} ✓`, { eta: 0, prog: 1 });
      job.handle.close();
      this.core.log('approach: arrived');
      return 'arrived';
    }
    job.progress = reading.progress;
    if (job.firstEta === null) job.firstEta = reading.etaMin;
    const etaChanged = reading.etaMin !== job.shownEta;
    job.shownEta = reading.etaMin;
    if (first) lens.show(this.frame(job), this);
    else lens.refresh(this.id, this.frame(job));
    if (first || etaChanged) {
      const text = `${who} is picking up ${job.handle.kid} ✓\n${approachLine(who, this.core.config.daycare.name, reading.etaMin)}`;
      await job.handle.tellFamily(text, { eta: Math.max(1, reading.etaMin ?? 1), prog: reading.progress });
    }
    this.core.log(`approach: ${first ? 'start' : 'update'}, ${reading.distanceM} m, eta ${reading.etaMin ?? '?'} min`);
    return first ? 'start' : 'update';
  }

  /** Called by the clock: a fix older than `lostAfterMin` means the location is lost. */
  tick(): void {
    const job = this.job;
    if (!job || job.arrived || job.lost || job.lastFixAt === null) return;
    if (this.core.clock.now() - job.lastFixAt > this.core.config.lostAfterMin * MINUTE) {
      job.lost = true;
      this.core.lens.refresh(this.id, this.frame(job));
      this.core.log('approach: location lost (no fix in time)');
    }
  }

  async onLens(_action: LensAction): Promise<void> {
    // Nothing to do by tap here: the frame only informs.
  }
}
