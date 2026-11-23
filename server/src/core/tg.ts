// The few Bot API calls the moments make, with the error handling they share.
// Everything goes through the BotApi port, so tests and the demo run against a fake.

import { TelegramError, type BotApi, type InlineKeyboard, type TgCallbackQuery, type TgMessage } from '../telegram.ts';

export interface MessageRef {
  chatId: number;
  messageId: number;
}

export async function sendText(api: BotApi, chatId: number, text: string, keyboard?: InlineKeyboard): Promise<MessageRef> {
  const msg = await api.call<TgMessage>('sendMessage', { chat_id: chatId, text, reply_markup: keyboard });
  return { chatId: msg.chat.id, messageId: msg.message_id };
}

/** Edits a message; "message is not modified" counts as done. Without a keyboard the buttons go away. */
export async function editText(api: BotApi, ref: MessageRef, text: string, keyboard?: InlineKeyboard): Promise<void> {
  try {
    await api.call('editMessageText', {
      chat_id: ref.chatId,
      message_id: ref.messageId,
      text,
      reply_markup: keyboard ?? { inline_keyboard: [] },
    });
  } catch (err) {
    if (err instanceof TelegramError && /not modified/i.test(err.description)) return;
    throw err;
  }
}

export async function answer(api: BotApi, cq: TgCallbackQuery, text?: string): Promise<void> {
  await api.call('answerCallbackQuery', { callback_query_id: cq.id, text: text?.slice(0, 200) });
}

/**
 * A reply only the presser sees (ephemeral message, Bot API 10.4: sendMessage with
 * ephemeral_message_parameters.callback_query_id and no chat_id), then answerCallbackQuery.
 * If Telegram refuses the ephemeral message, the presser gets the same text as a toast.
 */
export async function replyToPresser(api: BotApi, cq: TgCallbackQuery, text: string): Promise<'ephemeral' | 'toast'> {
  try {
    await api.call('sendMessage', { text, ephemeral_message_parameters: { callback_query_id: cq.id } });
  } catch (err) {
    if (!(err instanceof TelegramError)) throw err;
    await answer(api, cq, text);
    return 'toast';
  }
  await answer(api, cq);
  return 'ephemeral';
}

/** A message sent as the business account owner (her), through her business connection. */
export async function sendAsOwner(api: BotApi, connectionId: string, chatId: number, text: string): Promise<MessageRef> {
  const msg = await api.call<TgMessage>('sendMessage', { business_connection_id: connectionId, chat_id: chatId, text });
  return { chatId: msg.chat.id, messageId: msg.message_id };
}

/** Callback data "<moment>:<action>:<round>[:<arg>]", at most 64 bytes. */
export function cb(moment: string, action: string, round: number, arg?: string): string {
  const data = [moment, action, String(round), ...(arg ? [arg] : [])].join(':');
  if (Buffer.byteLength(data, 'utf8') > 64) throw new Error(`callback data longer than 64 bytes: ${data}`);
  return data;
}

export function parseCb(data: string | undefined): { moment: string; action: string; round: number; arg: string | null } | null {
  const m = /^([a-z]{2}):([a-z]+):(\d{1,9})(?::([a-z0-9]{1,12}))?$/.exec(data ?? '');
  if (!m) return null;
  return { moment: m[1]!, action: m[2]!, round: Number(m[3]), arg: m[4] ?? null };
}
