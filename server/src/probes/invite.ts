// Probe "invite": the owner's botinvite link (Bot API 10.5) and a ?start= deep link,
// plus the handler for the two ways a person arrives in the private chat with the bot.

import type { BotApi, TgBotFullInfo, TgMessage, TgUpdate } from '../telegram.ts';
import { botInviteLink, describeJoin, startLink, type JoinEvent } from '../links.ts';

export async function inviteLinks(api: BotApi, payload: string): Promise<{ username: string; botinvite: string; start: string; note: string }> {
  const me = await api.call<TgBotFullInfo>('getMe');
  if (!me.username) throw new Error('bot has no username');
  return {
    username: me.username,
    botinvite: botInviteLink(me.username),
    start: startLink(me.username, payload),
    note: 'botinvite works only when pressed by the bot owner (invites up to 10 users at once); ?start= works for anyone',
  };
}

export function greeting(ev: JoinEvent): string {
  const name = ev.user?.first_name ?? 'there';
  if (ev.kind === 'botinvite') return `Hi ${name}! ${ev.inviter.first_name} added you to Said & Done. You'll get short requests here, like "Who picks up Ronan?"`;
  if (ev.kind === 'start') return `Hi ${name}! You're in Said & Done${ev.payload ? ` (code ${ev.payload})` : ''}. You'll get short requests here.`;
  return `Hi ${name}! You're in Said & Done.`;
}

export function describeJoinEvent(ev: JoinEvent): string {
  const who = ev.user ? `${ev.user.first_name} (${ev.user.id})` : 'unknown user';
  if (ev.kind === 'botinvite') return `botinvite: ${who} invited by ${ev.inviter.first_name} (${ev.inviter.id}) in chat ${ev.chatId}`;
  if (ev.kind === 'start') return `start: ${who} payload "${ev.payload}" in chat ${ev.chatId}`;
  return `write_access_allowed: ${who} via ${ev.via} in chat ${ev.chatId}`;
}

/** Returns a printable line for a join, or null for other messages. Greets only if asked. */
export async function handleJoinUpdate(api: BotApi, update: TgUpdate, botUsername: string, greet: boolean): Promise<string | null> {
  const msg: TgMessage | undefined = update.message;
  if (!msg || msg.chat.type !== 'private') return null;
  const ev = describeJoin(msg, botUsername);
  if (!ev) return null;
  let line = describeJoinEvent(ev);
  if (greet) {
    const sent = await api.call<TgMessage>('sendMessage', { chat_id: ev.chatId, text: greeting(ev) });
    line += ` → greeted (message ${sent.message_id})`;
  }
  return line;
}
