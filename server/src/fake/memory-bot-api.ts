// An in-memory Telegram Bot API for tests and `npm run demo:day`: no sockets, no network.
// It records every call, keeps what each chat would show now (texts after edits, buttons,
// ephemeral replies, messages sent as her), and fails on request like the real server.

import { TelegramError, type BotApi, type InlineButton, type TgBusinessConnection, type TgChat } from '../telegram.ts';
import type { Clock } from '../core/clock.ts';

export interface MemoryCall {
  method: string;
  params: Record<string, any>;
}

export interface ShownMessage {
  chatId: number;
  messageId: number;
  text: string;
  buttons: string[];
  /** callback_data of each button, same order */
  data: string[];
  /** sent as the business account owner */
  asOwner: boolean;
  edits: number;
}

export interface Ephemeral {
  callbackQueryId: string;
  text: string;
}

export class MemoryBotApi implements BotApi {
  readonly calls: MemoryCall[] = [];
  readonly messages = new Map<string, ShownMessage>();
  readonly ephemerals: Ephemeral[] = [];
  readonly toasts: Array<{ callbackQueryId: string; text: string | null }> = [];
  /** chat id → chat; anything unknown is a private chat (positive id) or a supergroup (negative id). */
  readonly chats = new Map<number, TgChat>();
  /** What getBusinessConnection returns, by id. */
  readonly businessConnections = new Map<string, TgBusinessConnection>();
  /** sendWidget answers 400 INPUT_MEDIA_WIDGET_NOT_ALLOWED unless true (what our bot got on 23.11). */
  widgetsAllowed = false;
  private nextId = 1000;
  private readonly failures = new Map<string, { code: number; description: string; times: number }>();
  private readonly clock: Clock;

  constructor(clock: Clock) {
    this.clock = clock;
  }

  redact(text: string): string {
    return text;
  }

  fail(method: string, code: number, description: string, times = 1): void {
    this.failures.set(method, { code, description, times });
  }

  callsOf(method: string): MemoryCall[] {
    return this.calls.filter((c) => c.method === method);
  }

  /** Current messages of a chat in order. */
  chat(chatId: number): ShownMessage[] {
    return [...this.messages.values()].filter((m) => m.chatId === chatId).sort((a, b) => a.messageId - b.messageId);
  }

  last(chatId: number): ShownMessage | undefined {
    return this.chat(chatId).at(-1);
  }

  private chatOf(id: number): TgChat {
    return this.chats.get(id) ?? { id, type: id < 0 ? 'supergroup' : 'private', first_name: id < 0 ? undefined : `User${id}` };
  }

  async call<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const p = JSON.parse(JSON.stringify(params)) as Record<string, any>;
    this.calls.push({ method, params: p });
    const f = this.failures.get(method);
    if (f && f.times > 0) {
      f.times -= 1;
      throw new TelegramError(method, f.code, f.description);
    }
    return this.dispatch(method, p) as T;
  }

  private dispatch(method: string, p: Record<string, any>): unknown {
    const date = Math.floor(this.clock.now() / 1000);
    switch (method) {
      case 'getMe':
        return { id: 9_000_000_001, is_bot: true, first_name: 'Said & Done', username: 'SaidDoneBot', can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false };
      case 'getChat':
        return this.chatOf(Number(p.chat_id));
      case 'getBusinessConnection': {
        const bc = this.businessConnections.get(String(p.business_connection_id));
        if (!bc) throw new TelegramError(method, 400, 'Bad Request: business connection not found (fake)');
        return bc;
      }
      case 'sendMessage': {
        if (p.chat_id == null) {
          if (!p.ephemeral_message_parameters?.callback_query_id) throw new TelegramError(method, 400, 'Bad Request: chat_id is empty');
          this.ephemerals.push({ callbackQueryId: p.ephemeral_message_parameters.callback_query_id, text: p.text });
          return { message_id: this.nextId++, date, chat: { id: 0, type: 'private' }, text: p.text };
        }
        const chat = this.chatOf(Number(p.chat_id));
        const shown: ShownMessage = { chatId: chat.id, messageId: this.nextId++, text: String(p.text), buttons: buttons(p.reply_markup), data: callbackData(p.reply_markup), asOwner: Boolean(p.business_connection_id), edits: 0 };
        this.messages.set(`${shown.chatId}:${shown.messageId}`, shown);
        return { message_id: shown.messageId, date, chat, text: shown.text, business_connection_id: p.business_connection_id };
      }
      case 'editMessageText': {
        const m = this.messages.get(`${p.chat_id}:${p.message_id}`);
        if (!m) throw new TelegramError(method, 400, 'Bad Request: message to edit not found');
        const next = buttons(p.reply_markup);
        if (m.text === p.text && m.buttons.join('|') === next.join('|')) throw new TelegramError(method, 400, 'Bad Request: message is not modified');
        m.text = String(p.text);
        m.buttons = next;
        m.data = callbackData(p.reply_markup);
        m.edits += 1;
        return { message_id: m.messageId, date, edit_date: date, chat: this.chatOf(m.chatId), text: m.text };
      }
      case 'answerCallbackQuery':
        this.toasts.push({ callbackQueryId: String(p.callback_query_id), text: p.text ?? null });
        return true;
      case 'sendWidget': {
        if (!this.widgetsAllowed) throw new TelegramError(method, 400, 'Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED');
        const chat = this.chatOf(Number(p.chat_id));
        const shown: ShownMessage = { chatId: chat.id, messageId: this.nextId++, text: `[widget] ${p.chat_data}`, buttons: [], data: [], asOwner: false, edits: 0 };
        this.messages.set(`${shown.chatId}:${shown.messageId}`, shown);
        return { message_id: shown.messageId, date, chat, widget: { html: p.html, chat_data: p.chat_data } };
      }
      case 'editMessageWidgetData': {
        const m = this.messages.get(`${p.chat_id}:${p.message_id}`);
        if (!m) throw new TelegramError(method, 400, 'Bad Request: message to edit not found');
        m.text = `[widget] ${p.chat_data}`;
        m.edits += 1;
        return true;
      }
      default:
        return true;
    }
  }
}

function buttons(markup: unknown): string[] {
  const rows = (markup as { inline_keyboard?: InlineButton[][] } | undefined)?.inline_keyboard ?? [];
  return rows.flat().map((b) => b.text);
}

function callbackData(markup: unknown): string[] {
  const rows = (markup as { inline_keyboard?: InlineButton[][] } | undefined)?.inline_keyboard ?? [];
  return rows.flat().map((b) => b.callback_data ?? '');
}
