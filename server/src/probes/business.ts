// Probe "business": what arrives when a Telegram account connects the bot as its chatbot
// (Settings → Chat automation / Business → Chatbots). Print only: nothing is sent on anyone's behalf.

import type { TgUpdate } from '../telegram.ts';

export const BUSINESS_UPDATES = ['business_connection', 'business_message', 'edited_business_message', 'deleted_business_messages'] as const;

function clip(text: string | undefined, max = 200): string {
  if (!text) return '';
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function summarizeBusiness(update: TgUpdate): string | null {
  const bc = update.business_connection;
  if (bc) {
    const rights = Object.entries(bc.rights ?? {})
      .filter(([, v]) => v)
      .map(([k]) => k);
    return `business_connection ${bc.id}: ${bc.user.first_name} (${bc.user.id}), ${bc.is_enabled ? 'enabled' : 'disabled'}, user_chat_id ${bc.user_chat_id}, rights [${rights.join(', ') || 'none'}]`;
  }
  const m = update.business_message ?? update.edited_business_message;
  if (m) {
    const kind = update.business_message ? 'business_message' : 'edited_business_message';
    const from = m.from ? `${m.from.first_name} (${m.from.id})` : 'unknown';
    const body = m.text != null ? `"${clip(m.text)}"` : m.location ? 'location' : '(non-text)';
    return `${kind} via ${m.business_connection_id ?? '?'} in chat ${m.chat.id} from ${from}: ${body}`;
  }
  const d = update.deleted_business_messages;
  if (d) return `deleted_business_messages via ${d.business_connection_id} in chat ${d.chat.id}: ${d.message_ids.join(', ')}`;
  return null;
}
