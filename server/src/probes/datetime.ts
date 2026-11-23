// Probe "datetime": a message with a date_time entity (Bot API 9.5) — each reader sees the
// time in their own zone; apps without support show the fallback text.

import type { BotApi, TgMessage, TgMessageEntity } from '../telegram.ts';
import { fallbackTime, withDateTime } from '../datetime.ts';

export interface DateTimeProbeResult {
  sent: { text: string; entities: TgMessageEntity[] };
  returned: { message_id: number; text?: string; entities?: TgMessageEntity[] };
  /** True when Telegram echoed the entity back with the same unix time. */
  kept: boolean;
}

export async function sendDateTime(
  api: BotApi,
  chatId: number | string,
  unixTime: number,
  opts: { format?: string; timeZone?: string; zoneLabel?: string; before?: string; after?: string } = {},
): Promise<DateTimeProbeResult> {
  const shown = fallbackTime(unixTime, opts.timeZone ?? 'America/New_York', opts.zoneLabel ?? 'ET');
  const built = withDateTime(opts.before ?? 'Call moved to ', shown, opts.after ?? '. Oleg sees it in his own time.', unixTime, opts.format ?? 't');
  const msg = await api.call<TgMessage>('sendMessage', { chat_id: chatId, text: built.text, entities: built.entities });
  const back = (msg.entities ?? []).find((e) => e.type === 'date_time');
  return {
    sent: built,
    returned: { message_id: msg.message_id, text: msg.text, entities: msg.entities },
    kept: Boolean(back && back.unix_time === unixTime),
  };
}
