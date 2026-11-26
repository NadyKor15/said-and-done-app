// The whole day in one place: every Telegram update goes to the moment it belongs to.
// Her own words (private chat with the bot, typed or transcribed) pick the moment:
// "quiet …" → quiet mode, "who picks up <kid> at 4:30?" → pickup, anything else → tasks.
// Names in what the bot writes come from the config (people[].name, kids[].name), not from code.

import type { TgBusinessConnection, TgCallbackQuery, TgMessage, TgUpdate } from '../telegram.ts';
import { BusinessLink } from './business.ts';
import type { Core } from './context.ts';
import { ApproachMoment, locationFix } from './moments/approach.ts';
import { AssignMoment } from './moments/assign.ts';
import { DecisionMoment } from './moments/decision.ts';
import { PickupMoment } from './moments/pickup.ts';
import { nextLocalTime, parseQuiet, QuietMoment } from './moments/quiet.ts';
import { answer, parseCb, sendText } from './tg.ts';
import { capitalize } from './text.ts';

/** Speech to text for her voice notes; the provider is chosen outside the core. */
export interface SpeechToText {
  transcribe(fileId: string): Promise<string>;
}

export interface KidConfig {
  name: string;
  aliases?: string[];
}

export interface DayOptions {
  stt?: SpeechToText;
  widgetHtml?: () => string;
  kids?: KidConfig[];
}

const UPDATE_KINDS = [
  'message',
  'edited_message',
  'callback_query',
  'widget_query',
  'business_connection',
  'business_message',
  'edited_business_message',
  'deleted_business_messages',
] as const;

/** One log line per update: ids, types and sizes, never the text of a message. */
export function describeUpdate(u: TgUpdate): string {
  const kind = UPDATE_KINDS.find((k) => u[k] !== undefined) ?? 'unknown';
  const parts = [`update ${u.update_id} ${kind}`];
  const m = u.message ?? u.edited_message ?? u.business_message ?? u.edited_business_message;
  if (m) {
    parts.push(`chat ${m.chat.id} (${m.chat.type})`, `msg ${m.message_id}`);
    if (m.from) parts.push(`from ${m.from.id}`);
    if (m.text != null) parts.push(`text ${[...m.text].length} chars`);
    if (m.location) parts.push(m.location.live_period != null ? 'live location' : 'location');
    if (m.voice) parts.push(`voice ${m.voice.duration} s`);
    if (m.write_access_allowed) parts.push('write access');
  }
  const cq = u.callback_query;
  if (cq) parts.push(`from ${cq.from.id}`, `data ${(cq.data ?? '').split(':').slice(0, 2).join(':')}`);
  if (u.widget_query) parts.push(`from ${u.widget_query.from.id}`, `data ${u.widget_query.data.length} bytes`);
  if (u.business_connection) parts.push(`connection ${u.business_connection.id} ${u.business_connection.is_enabled ? 'enabled' : 'disabled'}`);
  if (u.deleted_business_messages) parts.push(`${u.deleted_business_messages.message_ids.length} deleted`);
  return parts.join(', ');
}

/** "Who picks up Ronan at 4:30?" / "Кто заберёт Ронана в 16:30?" → kid and time. */
export function parsePickup(text: string, kids: KidConfig[] = []): { kid: string; at: string | null } | null {
  // Speech to text writes the same time as "4:30", "4.30", "4 30" or "four thirty"; all become "4:30".
  const time = String.raw`(\d{1,2}(?:[:.\s]\d{2})?|(?:${HOUR_WORDS})(?:\s+(?:${MINUTE_WORDS}))?)\b`;
  const en = new RegExp(String.raw`\bwho(?:'s|\s+is|\s+will|\s+can)?\s+pick(?:s|ing)?\s+up\s+(\p{L}+)(?:\s+(?:at|by)\s+${time})?`, 'iu').exec(text);
  const ru = /кто\s+(?:заберёт|заберет|забирает)\s+(\p{L}+)(?:\s+(?:в|к)\s+(\d{1,2}(?:[:.]\d{2})?))?/iu.exec(text);
  const m = en ?? ru;
  if (!m) return null;
  const word = m[1]!.toLowerCase();
  const kid = kids.find((k) => k.name.toLowerCase() === word || (k.aliases ?? []).some((a) => a.toLowerCase() === word));
  return { kid: kid?.name ?? capitalize(m[1]!), at: m[2] ? normalizeTime(m[2]) : null };
}

const HOURS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const MINUTES: Record<string, string> = { fifteen: '15', thirty: '30', 'forty-five': '45', 'forty five': '45', 'o\'clock': '' };
const HOUR_WORDS = HOURS.join('|');
const MINUTE_WORDS = Object.keys(MINUTES).join('|');

/** "4.30" / "4 30" / "four thirty" → "4:30"; "4" and "four" → "4". */
function normalizeTime(raw: string): string {
  const t = raw.trim().toLowerCase();
  const digits = /^(\d{1,2})(?:[:.\s](\d{2}))?$/.exec(t);
  if (digits) return digits[2] ? `${digits[1]}:${digits[2]}` : digits[1]!;
  const [h, ...rest] = t.split(/\s+/);
  const hour = String(HOURS.indexOf(h!) + 1);
  const min = MINUTES[rest.join(' ')];
  return min ? `${hour}:${min}` : hour;
}

/** Her /start hint, with the first team member and the first kid of the config. */
export function ownerHint(teamName: string | undefined, kid: string | undefined): string {
  const pickup = kid ? `"Who picks up ${kid} at 4:30?"` : '"Who picks up at 4:30?"';
  return `Hi! Type or say what needs doing. "Everyone: …", "${teamName ?? 'Name'}: …", "Quiet until 4", ${pickup}`;
}

/** The welcome for someone who joined; family gets the pickup example with the config's kid. */
export function welcomeText(person: { name: string; circle: 'team' | 'family' }, ownerName: string, kid: string | undefined): string {
  const example = kid ? `"Who picks up ${kid}?"` : '"Who picks up today?"';
  const what = person.circle === 'family' ? `short family requests, like ${example}` : 'short work tasks with one button to answer';
  return `Hi ${person.name}! ${ownerName} added you to Said & Done. You'll get ${what} here.`;
}

export class SaidAndDone {
  readonly core: Core;
  readonly business = new BusinessLink();
  readonly assign: AssignMoment;
  readonly decision: DecisionMoment;
  readonly quiet: QuietMoment;
  readonly approach: ApproachMoment;
  readonly pickup: PickupMoment;
  private readonly opts: DayOptions;
  private readonly seen = new Set<number>();
  private readonly seenOrder: number[] = [];

  constructor(core: Core, opts: DayOptions = {}) {
    this.core = core;
    this.opts = opts;
    this.assign = new AssignMoment(core);
    this.decision = new DecisionMoment(core, this.business);
    this.quiet = new QuietMoment(core, this.business);
    this.approach = new ApproachMoment(core);
    this.pickup = new PickupMoment(core, this.approach, { widgetHtml: opts.widgetHtml });
  }

  /** The first kid of the config (kids[0].name); undefined in an old config without kids. */
  get kidName(): string | undefined {
    return this.opts.kids?.find((k) => k.name.trim())?.name;
  }

  /** Telegram may deliver an update twice (a restart before the offset moved): handle it once. */
  private firstTime(updateId: number): boolean {
    if (this.seen.has(updateId)) return false;
    this.seen.add(updateId);
    this.seenOrder.push(updateId);
    if (this.seenOrder.length > 5000) this.seen.delete(this.seenOrder.shift()!);
    return true;
  }

  async handleUpdate(u: TgUpdate): Promise<void> {
    if (!this.firstTime(u.update_id)) {
      this.core.log(`update ${u.update_id} repeated, skipped`);
      return;
    }
    this.core.log(describeUpdate(u));
    if (u.callback_query) return this.onCallback(u.callback_query);
    if (u.widget_query) {
      await this.pickup.onWidgetQuery(u.widget_query);
      return;
    }
    if (u.business_connection) {
      const c = this.business.onConnection(u.business_connection);
      if (c.userId !== this.core.config.owner.telegramId) this.core.log(`business connection ${c.id} is not the owner's account, ignored for replies`);
      return;
    }
    if (u.business_message) return this.onBusinessMessage(u.business_message);
    if (u.edited_business_message || u.deleted_business_messages) return;
    const fix = locationFix(u);
    const herPin = fix && !fix.live && !fix.edited && fix.userId === this.core.config.owner.telegramId;
    if (fix && !herPin) {
      await this.approach.onFix(fix);
      return;
    }
    if (u.message) return this.onMessage(u.message);
  }

  /** Clock tick (every 30 s in production, by hand in tests): quiet mode end, lost location. */
  async tick(): Promise<void> {
    this.quiet.isOn();
    this.approach.tick();
  }

  /** Her words, typed or transcribed. Returns which moment took them. */
  async say(text: string): Promise<'quiet' | 'pickup' | 'assign'> {
    const q = parseQuiet(text);
    if (q) {
      if (!q.on) await this.quiet.turnOff();
      else {
        const until = q.untilHour == null ? null : nextLocalTime(this.core.clock.now(), this.core.config.timeZone, q.untilHour, q.untilMinute, q.meridiem);
        await this.quiet.turnOn(until);
      }
      return 'quiet';
    }
    const p = parsePickup(text, this.opts.kids);
    if (p) {
      await this.pickup.start(p.kid, p.at);
      return 'pickup';
    }
    await this.assign.fromPhrase(text);
    return 'assign';
  }

  private async onMessage(m: TgMessage): Promise<void> {
    if (m.chat.type !== 'private' || !m.from) return;
    const { api, config, roster } = this.core;
    if (m.from.id === config.owner.telegramId) {
      if (m.text?.startsWith('/start')) {
        await sendText(api, m.chat.id, ownerHint(roster.circle('team')[0]?.name, this.kidName));
        return;
      }
      // A pin she sends (not a live location) becomes the pickup place: "this is the daycare".
      if (m.location && !m.location.live_period) {
        const place = config.daycare;
        place.lat = m.location.latitude;
        place.lon = m.location.longitude;
        await sendText(api, m.chat.id, `${place.name} is here now ✓ Arrival counts within ${place.radiusM} m.`);
        this.core.log(`place: ${place.name} set from her pin`);
        return;
      }
      if (m.voice) {
        if (!this.opts.stt) {
          await sendText(api, m.chat.id, 'Voice notes need speech-to-text, which is not set up yet. Please type it.');
          return;
        }
        const text = await this.opts.stt.transcribe(m.voice.file_id);
        await this.say(text);
        return;
      }
      if (m.text) await this.say(m.text);
      return;
    }
    // Someone else in their private chat with the bot: joining is the only thing we handle.
    const wa = m.write_access_allowed;
    if (wa?.inviter) {
      const person = wa.inviter.id === config.owner.telegramId ? roster.match(m.from) : undefined;
      if (person) await this.welcome(person.key, m.from.id, m.chat.id);
      else this.core.log(`join: invited user ${m.from.id} does not match the roster`);
      return;
    }
    const start = /^\/start(?:@\w+)?(?:\s+([A-Za-z0-9_-]{1,64}))?\s*$/.exec(m.text ?? '');
    if (start) {
      const person = roster.byStartCode(start[1] ?? '') ?? roster.byTelegramId(m.from.id);
      if (person && (person.telegramId === undefined || person.telegramId === m.from.id)) {
        await this.welcome(person.key, m.from.id, m.chat.id);
      } else {
        await sendText(api, m.chat.id, `Hi! Ask ${config.owner.name} for your personal link to join.`);
        this.core.log(`join: /start from user ${m.from.id} without a known code`);
      }
    }
  }

  private async welcome(key: string, userId: number, chatId: number): Promise<void> {
    const { roster, api, config } = this.core;
    const person = roster.byKey(key)!;
    roster.join(person, { id: userId });
    await sendText(api, chatId, welcomeText(person, config.owner.name, this.kidName));
    this.core.log(`join: ${person.key} joined`);
  }

  /** A connection made before this process started is fetched once by its id. */
  private async connection(id: string | undefined) {
    const known = this.business.get(id);
    if (known || !id) return known;
    try {
      return this.business.onConnection(await this.core.api.call<TgBusinessConnection>('getBusinessConnection', { business_connection_id: id }));
    } catch (err) {
      this.core.log(`getBusinessConnection failed (${err instanceof Error ? err.message : 'error'})`);
      return undefined;
    }
  }

  private async onBusinessMessage(m: TgMessage): Promise<void> {
    const conn = await this.connection(m.business_connection_id);
    if (!conn || conn.userId !== this.core.config.owner.telegramId) {
      this.core.log('business message for an unknown connection, ignored');
      return;
    }
    if (!m.from || m.from.id === conn.userId) return; // her own message in that chat
    const allowed = this.core.config.businessChats;
    if (allowed && !allowed.includes(m.chat.id)) {
      this.core.log('business message from a chat outside businessChats, ignored');
      return;
    }
    this.business.noteIncoming(conn.id, m.chat.id, m.date * 1000);
    if (!m.text) return;
    const from = this.core.roster.match(m.from)?.name ?? m.from.first_name;
    const input = { connectionId: conn.id, chatId: m.chat.id, from, text: m.text };
    if (this.quiet.isOn()) await this.quiet.onIncoming(input);
    else await this.decision.onIncoming(input);
  }

  private async onCallback(cq: TgCallbackQuery): Promise<void> {
    const parsed = parseCb(cq.data);
    if (parsed?.moment === 'as') return this.assign.onCallback(cq, parsed.action, parsed.round, parsed.arg);
    if (parsed?.moment === 'pk') return this.pickup.onCallback(cq, parsed.action, parsed.round);
    return answer(this.core.api, cq);
  }
}
