// 15:00 · Quiet mode. While it is on, people who write to her get one automatic reply as her
// (once per chat), nothing reaches the lens, and only urgent messages break through:
// "quiet mode · Nanny: URGENT · Daycare closes today at 4:30".

import type { Core } from '../context.ts';
import type { BusinessLink } from '../business.ts';
import { localMinutes, MINUTE, timeLabel } from '../clock.ts';
import type { LensAction, LensOwner } from '../lens-hub.ts';
import { urgentLine } from '../planner.ts';
import { sendAsOwner, sendText } from '../tg.ts';

interface Quiet {
  until: number | null;
  replied: Set<string>;
  urgent: { from: string; line: string } | null;
}

/** "quiet", "quiet mode until 4", "quiet until 4:30 pm", "quiet off", "тихий режим до 16". */
export function parseQuiet(text: string): { on: false } | { on: true; untilHour: number | null; untilMinute: number; meridiem: 'am' | 'pm' | null } | null {
  // \b is ASCII-only in JS: word ends are checked with \p{L} so Cyrillic works too.
  const m = /^\s*(?:quiet(?:\s+mode)?|тихий\s+режим)(?=$|[^\p{L}])(.*)$/iu.exec(text);
  if (!m) return null;
  const rest = m[1]!.trim().toLowerCase();
  if (/^(off|stop|end|выкл|выключи|стоп)(?=$|[^\p{L}])/u.test(rest)) return { on: false };
  const t = /(?:until|till|до)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/.exec(rest);
  if (!t) return { on: true, untilHour: null, untilMinute: 0, meridiem: null };
  return { on: true, untilHour: Number(t[1]), untilMinute: Number(t[2] ?? 0), meridiem: (t[3] as 'am' | 'pm' | undefined) ?? null };
}

/** Next moment (ms) when the local clock shows hour:minute; a bare "4" after noon means 4 PM. */
export function nextLocalTime(nowMs: number, timeZone: string, hour: number, minute: number, meridiem: 'am' | 'pm' | null): number {
  let h = hour % 24;
  if (meridiem === 'pm' && h < 12) h += 12;
  if (meridiem === 'am' && h === 12) h = 0;
  const now = localMinutes(nowMs, timeZone);
  let delta = h * 60 + minute - now;
  if (delta <= 0 && meridiem === null && h < 12) delta += 12 * 60;
  if (delta <= 0) delta += 24 * 60;
  const startOfMinute = nowMs - (nowMs % MINUTE);
  return startOfMinute + delta * MINUTE;
}

export class QuietMoment implements LensOwner {
  readonly id = 'quiet';
  private readonly core: Core;
  private readonly business: BusinessLink;
  private quiet: Quiet | null = null;

  constructor(core: Core, business: BusinessLink) {
    this.core = core;
    this.business = business;
  }

  /** Also ends quiet mode when its time is over. */
  isOn(): boolean {
    if (this.quiet?.until != null && this.core.clock.now() >= this.quiet.until) {
      this.quiet = null;
      this.core.lens.release(this.id);
      this.core.log('quiet: ended by time');
    }
    return this.quiet !== null;
  }

  get until(): number | null {
    return this.quiet?.until ?? null;
  }

  async turnOn(until: number | null): Promise<void> {
    this.quiet = { until, replied: new Set(), urgent: null };
    this.core.lens.show({ kind: 'quiet', urgent: null }, this);
    const { api, config } = this.core;
    const till = until != null ? ` until ${timeLabel(until, config.timeZone)}` : '';
    await sendText(api, config.owner.telegramId, `Quiet mode on${till}. People who write get one short reply from you; urgent messages still reach the glasses.`);
    this.core.log(`quiet: on${until != null ? ` until ${new Date(until).toISOString()}` : ''}`);
  }

  async turnOff(): Promise<void> {
    if (!this.quiet) return;
    this.quiet = null;
    this.core.lens.release(this.id);
    await sendText(this.core.api, this.core.config.owner.telegramId, 'Quiet mode off.');
    this.core.log('quiet: off');
  }

  /** A message to her while quiet: urgent → lens, otherwise one automatic reply per chat. */
  async onIncoming(input: { connectionId: string; chatId: number; from: string; text: string }): Promise<'urgent' | 'replied' | 'already-replied' | 'blocked'> {
    const q = this.quiet;
    if (!q) throw new Error('quiet mode is off');
    const { planner, config, api, clock } = this.core;
    if (await planner.isUrgent({ from: input.from, text: input.text }, config.urgent)) {
      q.urgent = { from: input.from, line: urgentLine(input.text, config.urgent.words) };
      this.core.lens.show({ kind: 'quiet', urgent: q.urgent }, this);
      this.core.log(`quiet: urgent from chat ${input.chatId}`);
      return 'urgent';
    }
    const key = `${input.connectionId}:${input.chatId}`;
    if (q.replied.has(key)) return 'already-replied';
    const blocker = this.business.replyBlocker(input.connectionId, input.chatId, clock.now());
    if (blocker) {
      this.core.log(`quiet: no auto-reply to chat ${input.chatId} (${blocker})`);
      return 'blocked';
    }
    q.replied.add(key);
    await sendAsOwner(api, input.connectionId, input.chatId, config.quietReply);
    this.core.log(`quiet: auto-replied to chat ${input.chatId}`);
    return 'replied';
  }

  async onLens(action: LensAction): Promise<void> {
    // A tap clears the urgent line; quiet mode itself stays on.
    if (action === 'click' && this.quiet?.urgent) {
      this.quiet.urgent = null;
      this.core.lens.refresh(this.id, { kind: 'quiet', urgent: null });
    }
  }
}
