// Builds Telegram updates the way the Bot API delivers them, timed by the (fake) clock.
// Used by the demo day and the tests.

import type { TgChat, TgUpdate, TgUser } from '../telegram.ts';
import { unixSeconds, type Clock } from '../core/clock.ts';

export const person = (id: number, first_name: string, username?: string): TgUser => ({ id, is_bot: false, first_name, username });

export interface Pressable {
  chatId: number;
  messageId: number;
}

export class UpdateFactory {
  private nextUpdate = 1;
  private nextMessage = 1;
  private nextQuery = 1;
  private readonly clock: Clock;

  constructor(clock: Clock) {
    this.clock = clock;
  }

  private get date(): number {
    return unixSeconds(this.clock.now());
  }

  private wrap(body: Omit<TgUpdate, 'update_id'>): TgUpdate {
    return { update_id: this.nextUpdate++, ...body };
  }

  private privateChat(user: TgUser): TgChat {
    return { id: user.id, type: 'private', first_name: user.first_name };
  }

  text(from: TgUser, text: string): TgUpdate {
    return this.wrap({ message: { message_id: this.nextMessage++, date: this.date, chat: this.privateChat(from), from, text } });
  }

  voice(from: TgUser, fileId: string, duration = 4): TgUpdate {
    return this.wrap({ message: { message_id: this.nextMessage++, date: this.date, chat: this.privateChat(from), from, voice: { file_id: fileId, duration } } });
  }

  start(from: TgUser, code?: string): TgUpdate {
    return this.text(from, code ? `/start ${code}` : '/start');
  }

  invited(from: TgUser, inviter: TgUser): TgUpdate {
    return this.wrap({ message: { message_id: this.nextMessage++, date: this.date, chat: this.privateChat(from), from, write_access_allowed: { inviter } } });
  }

  press(from: TgUser, at: Pressable, data: string): TgUpdate {
    const chat: TgChat = at.chatId < 0 ? { id: at.chatId, type: 'supergroup', title: 'Group' } : { id: at.chatId, type: 'private' };
    return this.wrap({
      callback_query: { id: `cq${this.nextQuery++}`, from, message: { message_id: at.messageId, date: this.date, chat }, chat_instance: `ci${at.chatId}`, data },
    });
  }

  businessConnection(id: string, owner: TgUser, rights: Record<string, boolean> = { can_reply: true, can_read_messages: true }, enabled = true): TgUpdate {
    return this.wrap({ business_connection: { id, user: owner, user_chat_id: owner.id, date: this.date, rights, is_enabled: enabled } });
  }

  /** A message someone writes to her; `from` = owner means she wrote it herself. */
  businessMessage(connectionId: string, from: TgUser, chatId: number, text: string): TgUpdate {
    return this.wrap({
      business_message: { message_id: this.nextMessage++, date: this.date, chat: { id: chatId, type: 'private', first_name: from.first_name }, from, text, business_connection_id: connectionId },
    });
  }

  /** First point of a live location; returns the update and the message id for later moves. */
  /** A one-off pin (no live_period). */
  pin(from: TgUser, lat: number, lon: number): TgUpdate {
    return this.wrap({ message: { message_id: this.nextMessage++, date: this.date, chat: this.privateChat(from), from, location: { latitude: lat, longitude: lon } } });
  }

  liveStart(from: TgUser, lat: number, lon: number): { update: TgUpdate; messageId: number } {
    const messageId = this.nextMessage++;
    const update = this.wrap({ message: { message_id: messageId, date: this.date, chat: this.privateChat(from), from, location: { latitude: lat, longitude: lon, live_period: 3600 } } });
    return { update, messageId };
  }

  liveMove(from: TgUser, messageId: number, lat: number, lon: number, startedAt: number): TgUpdate {
    return this.wrap({
      edited_message: { message_id: messageId, date: startedAt, edit_date: this.date, chat: this.privateChat(from), from, location: { latitude: lat, longitude: lon, live_period: 3600 } },
    });
  }

  liveStop(from: TgUser, messageId: number, lat: number, lon: number, startedAt: number): TgUpdate {
    return this.wrap({ edited_message: { message_id: messageId, date: startedAt, edit_date: this.date, chat: this.privateChat(from), from, location: { latitude: lat, longitude: lon } } });
  }
}
