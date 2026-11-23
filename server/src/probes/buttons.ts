// Probe "buttons": the fallback card without a widget — a message with
// "I'll take it / Share live location" buttons. The first press wins, the message changes
// for everyone, and the presser gets an ephemeral reply only they can see
// (ephemeral replies to callback queries: Bot API 10.4, any chat except channel DMs).

import type { BotApi, InlineKeyboard, TgCallbackQuery, TgMessage } from '../telegram.ts';
import { TelegramError } from '../telegram.ts';
import { PickupBoard, pickupText, type Recipient } from '../pickup.ts';
import { LOCATION_HINT } from './widget.ts';

export function pickupKeyboard(taken: boolean): InlineKeyboard {
  const loc = { text: 'Share live location', callback_data: 'loc' };
  return taken ? { inline_keyboard: [[loc]] } : { inline_keyboard: [[{ text: 'I’ll take it', callback_data: 'take', style: 'primary' }], [loc]] };
}

export async function sendPickupButtons(api: BotApi, chatId: number | string, board: PickupBoard): Promise<TgMessage> {
  return api.call<TgMessage>('sendMessage', { chat_id: chatId, text: pickupText(board), reply_markup: pickupKeyboard(Boolean(board.takenBy)) });
}

/**
 * Sends `text` only to the presser. Returns "ephemeral" or "toast (…)" when the ephemeral
 * send failed and we fell back to the answerCallbackQuery notification.
 */
export async function replyToPresser(api: BotApi, cq: TgCallbackQuery, text: string, useEphemeral: boolean): Promise<string> {
  if (useEphemeral) {
    try {
      await api.call('sendMessage', { text, ephemeral_message_parameters: { callback_query_id: cq.id } });
      await api.call('answerCallbackQuery', { callback_query_id: cq.id });
      return 'ephemeral';
    } catch (err) {
      const why = err instanceof TelegramError ? `${err.errorCode} ${err.description}` : String(err);
      await api.call('answerCallbackQuery', { callback_query_id: cq.id, text: text.slice(0, 200) });
      return `toast (ephemeral failed: ${why})`;
    }
  }
  await api.call('answerCallbackQuery', { callback_query_id: cq.id, text: text.slice(0, 200) });
  return 'toast';
}

export async function handlePickupCallback(api: BotApi, cq: TgCallbackQuery, board: PickupBoard, useEphemeral: boolean): Promise<string> {
  const me: Recipient = { userId: cq.from.id, name: cq.from.first_name };
  const where = cq.message ? `chat ${cq.message.chat.id} (${cq.message.chat.type})` : 'inline message';
  if (cq.data === 'take') {
    const res = board.take(me);
    if (res.ok) {
      if (cq.message) {
        await api.call('editMessageText', {
          chat_id: cq.message.chat.id,
          message_id: cq.message.message_id,
          text: pickupText(board),
          reply_markup: pickupKeyboard(true),
        });
      }
      const how = await replyToPresser(api, cq, `You’re picking up ${board.kid} at ${board.at} ✓`, useEphemeral);
      return `take by ${me.name} in ${where}: first → message updated, reply ${how}`;
    }
    const how = await replyToPresser(api, cq, res.again ? 'You already took it ✓' : `${res.by.name} already took it`, useEphemeral);
    return `take by ${me.name} in ${where}: ${res.again ? 'again' : `already ${res.by.name}`}, reply ${how}`;
  }
  if (cq.data === 'loc') {
    const how = await replyToPresser(api, cq, LOCATION_HINT, useEphemeral);
    return `loc by ${me.name} in ${where}: hint ${how}`;
  }
  await api.call('answerCallbackQuery', { callback_query_id: cq.id });
  return `unknown button "${cq.data ?? ''}" from ${me.name}`;
}
