// "date_time" message entity (Bot API 9.5): Telegram shows the time in each reader's own
// time zone and format. Offsets and lengths are UTF-16 code units (JS string length).

import type { TgMessageEntity } from './telegram.ts';

/** Bot API: the format must match r|w?[dD]?[tT]? (empty = show the text as is). */
export const DATE_TIME_FORMAT = /^(r|w?[dD]?[tT]?)$/;

export function isValidDateTimeFormat(format: string): boolean {
  return DATE_TIME_FORMAT.test(format);
}

export interface DateTimeText {
  text: string;
  entities: TgMessageEntity[];
}

/**
 * Builds `${before}${shown}${after}` with a date_time entity over `shown`.
 * `shown` is the fallback text (what apps without support display).
 */
export function withDateTime(before: string, shown: string, after: string, unixTime: number, format = 't'): DateTimeText {
  if (!isValidDateTimeFormat(format)) throw new Error(`invalid date_time format "${format}"`);
  if (!Number.isInteger(unixTime) || unixTime <= 0) throw new Error(`invalid unix time ${unixTime}`);
  if (!shown) throw new Error('date_time entity needs visible text');
  const entity: TgMessageEntity = { type: 'date_time', offset: before.length, length: shown.length, unix_time: unixTime };
  if (format) entity.date_time_format = format;
  return { text: `${before}${shown}${after}`, entities: [entity] };
}

/** Accepts unix seconds or an ISO 8601 date-time with a zone ("2026-11-24T11:30:00-05:00"). */
export function parseWhen(input: string): number {
  if (/^\d{9,11}$/.test(input)) return Number(input);
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(input)) throw new Error(`time "${input}" needs a zone (Z or ±hh:mm) or unix seconds`);
  const ms = Date.parse(input);
  if (Number.isNaN(ms)) throw new Error(`cannot parse time "${input}"`);
  return Math.floor(ms / 1000);
}

/** Fallback text in a fixed zone, e.g. "11:30 AM ET" for America/New_York. */
export function fallbackTime(unixTime: number, timeZone: string, label: string): string {
  const s = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone }).format(new Date(unixTime * 1000));
  return label ? `${s} ${label}` : s;
}
