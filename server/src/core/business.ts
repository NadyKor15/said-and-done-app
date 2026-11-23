// Her Telegram account connected to the bot (Settings → Chat automation / Business → Chatbots).
// The bot may answer as her only with the "reply" right and only in chats where someone wrote
// to her in the last 24 hours, so every incoming message is timed here.

import type { TgBusinessConnection } from '../telegram.ts';
import { HOUR } from './clock.ts';

export const REPLY_WINDOW_MS = 24 * HOUR;

export interface BusinessConnection {
  id: string;
  userId: number;
  enabled: boolean;
  canReply: boolean;
  canRead: boolean;
}

export type ReplyBlocker = 'not-connected' | 'disabled' | 'no-reply-right' | 'older-than-24h';

export class BusinessLink {
  private readonly connections = new Map<string, BusinessConnection>();
  private readonly lastIncoming = new Map<string, number>();

  onConnection(bc: TgBusinessConnection): BusinessConnection {
    const rights = bc.rights ?? {};
    const legacy = bc as unknown as { can_reply?: boolean };
    const conn: BusinessConnection = {
      id: bc.id,
      userId: bc.user.id,
      enabled: bc.is_enabled,
      canReply: Boolean(rights.can_reply ?? legacy.can_reply),
      canRead: Boolean(rights.can_read_messages),
    };
    this.connections.set(bc.id, conn);
    return conn;
  }

  get(id: string | undefined): BusinessConnection | undefined {
    return id ? this.connections.get(id) : undefined;
  }

  /** Message written TO her (not by her). */
  noteIncoming(connectionId: string, chatId: number, atMs: number): void {
    const key = `${connectionId}:${chatId}`;
    this.lastIncoming.set(key, Math.max(atMs, this.lastIncoming.get(key) ?? 0));
  }

  lastIncomingAt(connectionId: string, chatId: number): number | null {
    return this.lastIncoming.get(`${connectionId}:${chatId}`) ?? null;
  }

  /** Why the bot cannot answer as her in this chat now; null = it can. */
  replyBlocker(connectionId: string, chatId: number, nowMs: number): ReplyBlocker | null {
    const conn = this.connections.get(connectionId);
    if (!conn) return 'not-connected';
    if (!conn.enabled) return 'disabled';
    if (!conn.canReply) return 'no-reply-right';
    const last = this.lastIncomingAt(connectionId, chatId);
    if (last == null || nowMs - last > REPLY_WINDOW_MS) return 'older-than-24h';
    return null;
  }
}

/** Lens lines and a Telegram explanation for each blocker. */
export function blockerText(blocker: ReplyBlocker, who: string): { lens: string[]; message: string } {
  switch (blocker) {
    case 'older-than-24h':
      return {
        lens: [`${who} wrote over 24 h ago`, 'Reply in Telegram yourself'],
        message: `I could not send your reply to ${who}: Telegram lets the bot answer for you only within 24 hours of their last message. Open the chat with ${who} and reply yourself.`,
      };
    case 'no-reply-right':
      return {
        lens: ['Bot may not reply for you', 'Allow "Reply" in Telegram'],
        message: 'I could not reply for you: the bot does not have the "Reply to messages" right. Telegram → Settings → Business (Chat automation) → Chatbots → Said & Done.',
      };
    case 'disabled':
    case 'not-connected':
      return {
        lens: ['Bot is not connected', 'Telegram → Chatbots'],
        message: 'I could not reply for you: the bot is not connected to your account. Telegram → Settings → Business (Chat automation) → Chatbots → add Said & Done.',
      };
  }
}
