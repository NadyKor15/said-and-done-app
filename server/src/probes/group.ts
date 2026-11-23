// Probe "group": one message to the work group with a "Got it" button; count who pressed.

import type { BotApi, InlineKeyboard, TgCallbackQuery, TgMessage } from '../telegram.ts';
import { AckTally } from '../ack.ts';
import { replyToPresser } from './buttons.ts';

export const DEFAULT_GROUP_TEXT = 'I’m at the clinic until 11, on Telegram. Main thing today: the shipment for Jane by 3:00 PM.';

export function ackKeyboard(label: string): InlineKeyboard {
  return { inline_keyboard: [[{ text: label, callback_data: 'ack', style: 'success' }]] };
}

export function ackText(base: string, tally: AckTally): string {
  const names = tally.names();
  return `${base}\n\n${tally.summary()}${names.length ? `\n✓ ${names.join(', ')}` : ''}`;
}

/** Expected count: --expect, else member count minus the bot itself. */
export async function expectedMembers(api: BotApi, chatId: number | string, expect: number | null): Promise<number> {
  if (expect != null) return expect;
  const count = await api.call<number>('getChatMemberCount', { chat_id: chatId });
  return Math.max(0, count - 1);
}

export async function sendAckMessage(api: BotApi, chatId: number | string, base: string, label: string, tally: AckTally): Promise<TgMessage> {
  return api.call<TgMessage>('sendMessage', { chat_id: chatId, text: ackText(base, tally), reply_markup: ackKeyboard(label) });
}

export async function handleAckCallback(
  api: BotApi,
  cq: TgCallbackQuery,
  ctx: { messageId: number; chatId: number; base: string; label: string; tally: AckTally; ephemeral: boolean },
): Promise<string | null> {
  if (cq.data !== 'ack' || !cq.message || cq.message.message_id !== ctx.messageId || cq.message.chat.id !== ctx.chatId) return null;
  const res = ctx.tally.press({ userId: cq.from.id, name: cq.from.first_name });
  if (res === 'new') {
    await api.call('editMessageText', { chat_id: ctx.chatId, message_id: ctx.messageId, text: ackText(ctx.base, ctx.tally), reply_markup: ackKeyboard(ctx.label) });
  }
  const how = await replyToPresser(api, cq, res === 'new' ? 'Noted ✓ Thanks!' : 'Already counted ✓', ctx.ephemeral);
  return `${res === 'new' ? 'ack' : 'ack again'} by ${cq.from.first_name} (${cq.from.id}) → ${ctx.tally.summary()}, reply ${how}`;
}
