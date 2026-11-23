// A fake Telegram Bot API on 127.0.0.1 for tests: records every call, answers like the
// real server for the methods the probes use, and serves queued updates to getUpdates.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TgUpdate } from '../server/src/telegram.ts';
import { createBotApi, type BotApi } from '../server/src/telegram.ts';

export const FAKE_TOKEN = '123456789:AAFakeTokenForTestsOnly_abcdefghijk';

export interface FakeCall {
  method: string;
  params: Record<string, any>;
  token: string;
}

type Reply = { ok: true; result: unknown } | { ok: false; error_code: number; description: string };

export class FakeBotApi {
  readonly calls: FakeCall[] = [];
  private queue: TgUpdate[] = [];
  private nextMessageId = 100;
  private failures = new Map<string, { code: number; description: string; times: number }>();
  private server: Server | null = null;
  /** chat id → { type, first_name } for getChat and message echoes. */
  chats = new Map<number, { type: 'private' | 'group' | 'supergroup'; first_name?: string; title?: string }>();
  memberCount = 4;
  me: Record<string, unknown> = {
    id: 123456789,
    is_bot: true,
    first_name: 'Said & Done',
    username: 'SaidDoneBot',
    active_usernames: ['SaidDoneBot'],
    can_join_groups: true,
    can_read_all_group_messages: false,
    supports_guest_queries: false,
    supports_inline_queries: false,
    needs_inline_query_location: false,
    can_connect_to_business: true,
    has_main_web_app: false,
    has_topics_enabled: false,
    allows_users_to_create_topics: false,
    has_topic_sidebar: false,
    can_manage_bots: false,
    supports_join_request_queries: false,
  };

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const m = /^\/bot([^/]+)\/(\w+)$/.exec(req.url ?? '');
        const reply: Reply = m ? this.dispatch(m[2]!, body ? JSON.parse(body) : {}, m[1]!) : { ok: false, error_code: 404, description: 'Not Found' };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(reply));
      });
    });
    await new Promise<void>((r) => this.server!.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
  }

  async api(): Promise<BotApi> {
    return createBotApi({ token: FAKE_TOKEN, baseUrl: await this.start() });
  }

  push(...updates: TgUpdate[]): void {
    this.queue.push(...updates);
  }

  /** The next `times` calls of `method` fail with this Bot API error. */
  fail(method: string, code: number, description: string, times = 1): void {
    this.failures.set(method, { code, description, times });
  }

  callsOf(method: string): FakeCall[] {
    return this.calls.filter((c) => c.method === method);
  }

  private chatOf(id: number) {
    const c = this.chats.get(id) ?? { type: id < 0 ? ('supergroup' as const) : ('private' as const), first_name: `User${id}` };
    return { id, ...c };
  }

  private dispatch(method: string, params: Record<string, any>, token: string): Reply {
    this.calls.push({ method, params, token });
    const f = this.failures.get(method);
    if (f && f.times > 0) {
      f.times -= 1;
      return { ok: false, error_code: f.code, description: f.description };
    }
    const now = 1_795_000_000;
    switch (method) {
      case 'getMe':
        return { ok: true, result: this.me };
      case 'getChat':
        return { ok: true, result: this.chatOf(Number(params.chat_id)) };
      case 'getChatMemberCount':
        return { ok: true, result: this.memberCount };
      case 'getUpdates': {
        const offset = Number(params.offset ?? 0);
        if (offset < 0) return { ok: true, result: this.queue.slice(offset) };
        if (offset > 0) this.queue = this.queue.filter((u) => u.update_id >= offset);
        return { ok: true, result: this.queue.slice(0, Number(params.limit ?? 100)) };
      }
      case 'sendMessage': {
        // An ephemeral reply to a callback query has no chat_id.
        const chat = params.chat_id != null ? this.chatOf(Number(params.chat_id)) : { id: 0, type: 'private' };
        return { ok: true, result: { message_id: this.nextMessageId++, date: now, chat, text: params.text, entities: params.entities } };
      }
      case 'sendWidget':
        return {
          ok: true,
          result: {
            message_id: this.nextMessageId++,
            date: now,
            chat: this.chatOf(Number(params.chat_id)),
            widget: { html: params.html, chat_data: params.chat_data, public_data: params.public_data, width: params.width, height: params.height },
          },
        };
      default:
        return { ok: true, result: true };
    }
  }
}

export function update(id: number, body: Omit<TgUpdate, 'update_id'>): TgUpdate {
  return { update_id: id, ...body };
}

export const user = (id: number, first_name: string) => ({ id, is_bot: false, first_name });
