// How people reach the bot: the owner's botinvite link (Bot API 10.5) or a ?start= deep link.

import type { TgMessage, TgUser } from './telegram.ts';

const USERNAME = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;
const START_PAYLOAD = /^[A-Za-z0-9_-]{1,64}$/;

function checkUsername(username: string): string {
  const u = username.replace(/^@/, '');
  if (!USERNAME.test(u)) throw new Error(`not a bot username: "${username}"`);
  return u;
}

/** Only the bot owner can use it: invites up to 10 users at once to the private chat with the bot. */
export function botInviteLink(botUsername: string): string {
  return `https://t.me/botinvite/${checkUsername(botUsername)}`;
}

export function startLink(botUsername: string, payload: string): string {
  if (!START_PAYLOAD.test(payload)) throw new Error('start payload must be 1-64 chars of A-Z a-z 0-9 _ -');
  return `https://t.me/${checkUsername(botUsername)}?start=${payload}`;
}

/** "/start abc" or "/start@SaidDoneBot abc" → "abc"; "/start" → ""; anything else → null. */
export function parseStart(text: string | undefined, botUsername?: string): string | null {
  if (!text) return null;
  const m = /^\/start(?:@([A-Za-z0-9_]+))?(?:\s+(\S+))?\s*$/.exec(text.trim());
  if (!m) return null;
  if (m[1] && botUsername && m[1].toLowerCase() !== botUsername.replace(/^@/, '').toLowerCase()) return null;
  return m[2] ?? '';
}

export type JoinEvent =
  | { kind: 'botinvite'; user: TgUser | undefined; inviter: TgUser; chatId: number }
  | { kind: 'start'; user: TgUser | undefined; payload: string; chatId: number }
  | { kind: 'write_access'; user: TgUser | undefined; via: string; chatId: number };

/** Classifies a private-chat message as a way someone joined the bot, or null. */
export function describeJoin(message: TgMessage, botUsername?: string): JoinEvent | null {
  const wa = message.write_access_allowed;
  if (wa) {
    if (wa.inviter) return { kind: 'botinvite', user: message.from, inviter: wa.inviter, chatId: message.chat.id };
    const via = wa.from_request ? 'web_app_request' : wa.web_app_name ? `web_app:${wa.web_app_name}` : wa.from_attachment_menu ? 'attachment_menu' : 'unknown';
    return { kind: 'write_access', user: message.from, via, chatId: message.chat.id };
  }
  const payload = parseStart(message.text, botUsername);
  if (payload !== null) return { kind: 'start', user: message.from, payload, chatId: message.chat.id };
  return null;
}
