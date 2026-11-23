// Probe "widget": send the pickup card as a Telegram HTML widget (Bot API 10.4) and change it.
// Production limits (core.telegram.org/bots/widgets): private chats with the bot only,
// protected content, the HTML never changes after sending, only chat_data/public_data do.

import type { BotApi, TgChat, TgMessage, TgWidgetQuery } from '../telegram.ts';
import { TelegramError } from '../telegram.ts';
import { PickupBoard, encodeCardState, type PickupStage, type Recipient } from '../pickup.ts';
import { assertWidgetFits, type WidgetSize } from '../widget-html.ts';

export const WIDGET_HEIGHT_HINT = 0; // 0 = automatic height (content height, 50-600 px)

export interface CardMessage {
  recipient: Recipient;
  chatId: number;
  messageId: number;
}

export interface WidgetProbeOptions {
  chatIds: number[];
  html: string;
  kid?: string;
  at?: string;
  place?: string;
  /** Name shown for the auto sequence ("Mike is picking up Ronan ✓"). */
  who?: string;
  time?: () => string;
}

export function clockLabel(date = new Date(), timeZone?: string): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone }).format(date);
}

/** Private chats only: the recipient's name comes from getChat. */
export async function resolveRecipients(api: BotApi, chatIds: number[]): Promise<Recipient[]> {
  const out: Recipient[] = [];
  for (const id of chatIds) {
    const chat = await api.call<TgChat>('getChat', { chat_id: id });
    if (chat.type !== 'private') throw new Error(`chat ${id} is a ${chat.type}: widgets work only in private chats with the bot in production`);
    out.push({ userId: chat.id, name: chat.first_name ?? String(chat.id) });
  }
  return out;
}

export interface SentCards {
  size: WidgetSize;
  board: PickupBoard;
  cards: CardMessage[];
  /** What Telegram returned for the first widget message, without the HTML. */
  echo: Record<string, unknown>;
}

export async function sendCards(api: BotApi, opts: WidgetProbeOptions, recipients: Recipient[]): Promise<SentCards> {
  const size = assertWidgetFits(opts.html);
  const time = opts.time ?? (() => clockLabel());
  const board = new PickupBoard({ kid: opts.kid ?? 'Ronan', at: opts.at ?? '4:30', place: opts.place ?? 'Daycare', recipients });
  const cards: CardMessage[] = [];
  let echo: Record<string, unknown> = {};
  for (const r of recipients) {
    const msg = await api.call<TgMessage>('sendWidget', {
      chat_id: r.userId,
      html: opts.html,
      chat_data: encodeCardState(board.stateFor(r, time())),
      allow_queries: true,
    });
    cards.push({ recipient: r, chatId: msg.chat.id, messageId: msg.message_id });
    if (cards.length === 1) {
      const { html, ...rest } = msg.widget ?? { html: '' };
      echo = { message_id: msg.message_id, widget: { ...rest, html_bytes: Buffer.byteLength(html ?? '', 'utf8') }, has_widget: Boolean(msg.widget) };
    }
  }
  return { size, board, cards, echo };
}

/** Writes every recipient's card from the board. "message is not modified" counts as done. */
export async function syncCards(api: BotApi, board: PickupBoard, cards: CardMessage[], time: string, live?: { eta: number; prog: number }): Promise<string[]> {
  const results: string[] = [];
  for (const c of cards) {
    try {
      await api.call('editMessageWidgetData', {
        chat_id: c.chatId,
        message_id: c.messageId,
        chat_data: encodeCardState(board.stateFor(c.recipient, time, live)),
      });
      results.push(`${c.recipient.name}: updated`);
    } catch (err) {
      if (err instanceof TelegramError && /not modified/i.test(err.description)) results.push(`${c.recipient.name}: unchanged`);
      else throw err;
    }
  }
  return results;
}

/** Auto sequence without anyone pressing: open → taken by `who` (→ live → done). */
export async function runSequence(
  api: BotApi,
  sent: SentCards,
  stages: PickupStage[],
  opts: { who: string; time: () => string; sleep: (ms: number) => Promise<void>; delayMs: number; print: (line: string) => void },
): Promise<void> {
  for (const stage of stages) {
    if (stage === 'open') continue; // already sent open
    await opts.sleep(opts.delayMs);
    if (!sent.board.takenBy) {
      // If the named person is one of the recipients, they take it (their card says "You're picking up").
      const real = sent.board.recipients.find((r) => r.name.toLowerCase() === opts.who.toLowerCase());
      sent.board.take(real ?? { userId: -1, name: opts.who });
    }
    const live = stage === 'live' ? { eta: 6, prog: 0.73 } : stage === 'done' ? { eta: 0, prog: 1 } : undefined;
    const res = await syncCards(api, sent.board, sent.cards, opts.time(), live);
    opts.print(`${stage}: ${res.join(', ')}`);
  }
}

export const LOCATION_HINT = 'Open 📎 → Location → Share My Live Location';

/** A press inside the widget (TelegramWidget.request) arrives as widget_query. */
export async function handleWidgetQuery(api: BotApi, q: TgWidgetQuery, sent: SentCards, time: string): Promise<string> {
  const me: Recipient = sent.board.recipients.find((r) => r.userId === q.from.id) ?? { userId: q.from.id, name: q.from.first_name };
  if (q.data === 'take') {
    const res = sent.board.take(me);
    if (res.ok) {
      await api.call('answerWidgetQuery', { widget_query_id: q.id, data: 'ok' });
      const synced = await syncCards(api, sent.board, sent.cards, time);
      return `take by ${me.name}: first, ${synced.join(', ')}`;
    }
    await api.call('answerWidgetQuery', { widget_query_id: q.id, data: res.again ? 'ok' : `taken:${res.by.name}` });
    return `take by ${me.name}: ${res.again ? 'again' : `already taken by ${res.by.name}`}`;
  }
  if (q.data === 'loc') {
    await api.call('answerWidgetQuery', { widget_query_id: q.id, data: `hint:${LOCATION_HINT}` });
    return `loc by ${me.name}: hint sent`;
  }
  await api.call('answerWidgetQuery', { widget_query_id: q.id, data: 'error:unknown request' });
  return `unknown request "${q.data}" from ${me.name}`;
}
