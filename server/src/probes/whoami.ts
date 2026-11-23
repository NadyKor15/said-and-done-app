import type { BotApi, TgBotFullInfo } from '../telegram.ts';
import { botInviteLink, startLink } from '../links.ts';

export interface WhoamiResult {
  id: number;
  username: string | null;
  first_name: string;
  can_join_groups: boolean;
  can_read_all_group_messages: boolean;
  supports_inline_queries: boolean;
  can_connect_to_business: boolean | null;
  has_main_web_app: boolean | null;
  active_usernames: string[];
  links: { botinvite: string; start: string } | null;
  /** Every field getMe returned, so new BotFullInfo fields show up without code changes. */
  fields: string[];
}

export async function whoami(api: BotApi): Promise<WhoamiResult> {
  const me = await api.call<TgBotFullInfo>('getMe');
  return {
    id: me.id,
    username: me.username ?? null,
    first_name: me.first_name,
    can_join_groups: me.can_join_groups,
    can_read_all_group_messages: me.can_read_all_group_messages,
    supports_inline_queries: me.supports_inline_queries,
    can_connect_to_business: me.can_connect_to_business ?? null,
    has_main_web_app: me.has_main_web_app ?? null,
    active_usernames: me.active_usernames ?? [],
    links: me.username ? { botinvite: botInviteLink(me.username), start: startLink(me.username, 'hello') } : null,
    fields: Object.keys(me).sort(),
  };
}
