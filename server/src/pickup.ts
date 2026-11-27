// "Who picks up Ronan?" — the first person who presses takes it, everyone sees the same.
// The widget's chat state (chat_data, <= 1024 bytes) is built here, one per recipient.

export type PickupStage = 'open' | 'taken' | 'live' | 'done';

/** Widget chat state. Short keys keep it far below the 1024-byte limit. */
export interface PickupCardState {
  v: 1;
  st: PickupStage;
  kid: string; // "Ronan"
  at: string; // "4:30"
  place: string; // "Daycare"
  who?: string; // who took it: "Mike"
  whoId?: number; // Telegram id of who took it (the widget compares it with viewer.id)
  eta?: number; // minutes to the place
  prog?: number; // 0..1 of the route
  also: string; // "Also sent to Mike and Nanny" / "Grandma · Nanny · Mike see the same"
  t: string; // time shown in the footer: "3:05 PM" or "live · 4:20 PM"
}

export const CHAT_DATA_LIMIT = 1024;

export function encodeCardState(state: PickupCardState): string {
  const json = JSON.stringify(state);
  const bytes = Buffer.byteLength(json, 'utf8');
  if (bytes > CHAT_DATA_LIMIT) throw new Error(`chat_data is ${bytes} bytes, limit ${CHAT_DATA_LIMIT}`);
  return json;
}

/** "Mike and Nanny", "Grandma, Mike and Nanny". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export interface Recipient {
  userId: number;
  name: string;
}

export type TakeResult = { ok: true; by: Recipient; first: true } | { ok: false; by: Recipient; first: false; again: boolean };

export class PickupBoard {
  readonly kid: string;
  readonly at: string;
  readonly place: string;
  readonly recipients: Recipient[];
  private taker: Recipient | null = null;

  constructor(opts: { kid: string; at: string; place: string; recipients: Recipient[] }) {
    this.kid = opts.kid;
    this.at = opts.at;
    this.place = opts.place;
    this.recipients = opts.recipients;
  }

  get takenBy(): Recipient | null {
    return this.taker;
  }

  /** First press wins; later presses learn who already took it. */
  take(by: Recipient): TakeResult {
    if (!this.taker) {
      this.taker = by;
      return { ok: true, by, first: true };
    }
    return { ok: false, by: this.taker, first: false, again: this.taker.userId === by.userId };
  }

  /** Chat state for the message in one recipient's private chat. */
  stateFor(recipient: Recipient, time: string, live?: { eta: number; prog: number }): PickupCardState {
    const base = { v: 1 as const, kid: this.kid, at: this.at, place: this.place };
    if (!this.taker) {
      const others = this.recipients.filter((r) => r.userId !== recipient.userId).map((r) => r.name);
      return { ...base, st: 'open', also: `Also sent to ${joinNames(others)}`, t: time };
    }
    const everyone = [...this.recipients.filter((r) => r.userId !== this.taker!.userId).map((r) => r.name), this.taker.name];
    const taker = { who: this.taker.name, whoId: this.taker.userId };
    if (live) {
      return { ...base, ...taker, st: live.eta <= 0 ? 'done' : 'live', eta: live.eta, prog: clamp01(live.prog), also: `${everyone.join(' · ')} ${everyone.length === 1 ? 'sees' : 'see'} the same`, t: `live · ${time}` };
    }
    if (recipient.userId === this.taker.userId) {
      const others = this.recipients.filter((r) => r.userId !== recipient.userId).map((r) => r.name);
      return { ...base, ...taker, st: 'taken', also: `Also sent to ${joinNames(others)}`, t: time };
    }
    return { ...base, ...taker, st: 'taken', also: `${everyone.join(' · ')} ${everyone.length === 1 ? 'sees' : 'see'} the same`, t: time };
  }
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

/** The text the bot uses when it falls back to plain messages and buttons (no widget). */
export function pickupText(board: PickupBoard): string {
  const t = board.takenBy;
  if (!t) return `${board.kid} at ${board.at} – no one to pick up yet`;
  return `${t.name} is picking up ${board.kid} ✓`;
}
