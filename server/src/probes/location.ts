// Probe "location": live location shared in the chat with the bot. The first point comes as
// `message.location` (with live_period), every move as `edited_message.location`.
// No Bot API method asks a user to start a live location: they start it themselves
// (📎 → Location → Share My Live Location); a request_location keyboard button sends one point only.

import type { TgMessage, TgUpdate } from '../telegram.ts';
import { Approach, formatDistance, type ApproachReading, type LatLon } from '../geo.ts';
import { approachLines } from '../lens.ts';

export interface LocationFix {
  userId: number | null;
  name: string;
  chatId: number;
  messageId: number;
  point: LatLon;
  at: number;
  live: boolean;
  edited: boolean;
}

export function locationFromUpdate(update: TgUpdate): LocationFix | null {
  const msg: TgMessage | undefined = update.message ?? update.edited_message;
  if (!msg?.location) return null;
  return {
    userId: msg.from?.id ?? null,
    name: msg.from?.first_name ?? 'someone',
    chatId: msg.chat.id,
    messageId: msg.message_id,
    point: { lat: msg.location.latitude, lon: msg.location.longitude },
    at: msg.edit_date ?? msg.date,
    live: msg.location.live_period != null,
    edited: Boolean(update.edited_message),
  };
}

/** One Approach per live-location message (a person can share again later). */
export class LocationTracker {
  private readonly approaches = new Map<string, Approach>();
  readonly target: LatLon;
  readonly place: string;
  readonly arriveRadiusM: number;

  constructor(target: LatLon, place = 'Daycare', arriveRadiusM = 80) {
    this.target = target;
    this.place = place;
    this.arriveRadiusM = arriveRadiusM;
  }

  handle(update: TgUpdate): { fix: LocationFix; reading: ApproachReading; line: string; lens: string[] } | null {
    const fix = locationFromUpdate(update);
    if (!fix) return null;
    const key = `${fix.chatId}:${fix.messageId}`;
    let ap = this.approaches.get(key);
    if (!ap) {
      ap = new Approach(this.target, { arriveRadiusM: this.arriveRadiusM });
      this.approaches.set(key, ap);
    }
    const reading = ap.update(fix.point, fix.at);
    const kind = fix.edited ? (fix.live ? 'live update' : 'live ended or static edit') : fix.live ? 'live start' : 'single point';
    const eta = reading.arrived ? 'arrived ✓' : reading.etaMin != null ? `~${reading.etaMin} min` : 'eta unknown';
    const line = `${fix.name} · ${formatDistance(reading.distanceM)} to ${this.place} · ${eta} (${kind})`;
    return { fix, reading, line, lens: approachLines(fix.name, this.place, reading.arrived ? 0 : reading.etaMin, reading.progress) };
  }
}
