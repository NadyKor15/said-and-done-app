// Live location → distance left and ETA to a fixed point (the daycare).

export interface LatLon {
  lat: number;
  lon: number;
}

const EARTH_RADIUS_M = 6_371_008.8;

export function haversineMeters(a: LatLon, b: LatLon): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function parseLatLon(text: string): LatLon {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text);
  if (!m) throw new Error(`expected "lat,lon", got "${text}"`);
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error(`coordinates out of range: ${text}`);
  return { lat, lon };
}

export interface ApproachReading {
  distanceM: number;
  /** Minutes to the target, rounded up; null until a speed is known. */
  etaMin: number | null;
  speedMps: number | null;
  arrived: boolean;
  /** 0..1 of the route since the first reading. */
  progress: number;
}

export interface ApproachOptions {
  arriveRadiusM?: number;
  /** Used for the ETA before two readings exist; null = no ETA until then. */
  fallbackSpeedMps?: number | null;
}

/**
 * GPS noise: a phone standing still "moves" a few metres between fixes. Live 24.11: Mike stood at
 * home, one jittery pair gave ≈0.6 m/s and the ETA jumped from 4 to 43 min. Moves shorter than this
 * keep the anchor (slow real movement still adds up over several fixes).
 */
export const JITTER_M = 20;
/** Below this the measured speed is not trusted for an ETA; the fallback speed is used. */
export const MIN_MOVING_MPS = 1;

/** Tracks one person approaching one point from successive live-location readings. */
export class Approach {
  readonly target: LatLon;
  private readonly arriveRadiusM: number;
  private readonly fallbackSpeedMps: number | null;
  private startDistance: number | null = null;
  private last: { at: number; point: LatLon } | null = null;
  private speed: number | null = null;

  constructor(target: LatLon, opts: ApproachOptions = {}) {
    this.target = target;
    this.arriveRadiusM = opts.arriveRadiusM ?? 80;
    this.fallbackSpeedMps = opts.fallbackSpeedMps === undefined ? 8 : opts.fallbackSpeedMps;
  }

  /** @param at unix seconds of the reading (message.date or edit_date). */
  update(point: LatLon, at: number): ApproachReading {
    const distanceM = haversineMeters(point, this.target);
    if (this.startDistance === null) this.startDistance = distanceM;
    if (!this.last) this.last = { at, point };
    else if (at > this.last.at) {
      const moved = haversineMeters(this.last.point, point);
      if (moved >= JITTER_M) {
        const instant = moved / (at - this.last.at);
        // Smooth so one jumpy fix does not swing the ETA.
        this.speed = this.speed === null ? instant : 0.6 * this.speed + 0.4 * instant;
        this.last = { at, point };
      } else {
        // Standing still until now: keep the point, move the clock, so the first real move after a
        // stop is timed from the last still fix, not from the start (that under-measured a drive).
        // Limitation: walking slower than JITTER_M per fix interval is never measured (fallback ETA).
        this.last = { at, point: this.last.point };
      }
    }
    const arrived = distanceM <= this.arriveRadiusM;
    const speed = this.speed !== null && this.speed >= MIN_MOVING_MPS ? this.speed : this.fallbackSpeedMps;
    const etaMin = arrived ? 0 : speed ? Math.max(1, Math.ceil(distanceM / speed / 60)) : null;
    const progress = this.startDistance > 0 ? Math.max(0, Math.min(1, 1 - distanceM / this.startDistance)) : 1;
    return { distanceM: Math.round(distanceM), etaMin, speedMps: this.speed, arrived, progress: arrived ? 1 : progress };
  }
}

export function formatDistance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}
