// What every moment of the day gets: the Bot API port, the clock, the planner, the people,
// the lens and the day's settings. No network and no real time inside the core.

import type { BotApi } from '../telegram.ts';
import type { Clock } from './clock.ts';
import type { LensHub } from './lens-hub.ts';
import type { Planner, UrgencyRules } from './planner.ts';
import type { Roster } from './roster.ts';

export interface DayConfig {
  /** The person who wears the glasses and owns the business account. */
  owner: { telegramId: number; name: string };
  timeZone: string;
  /** Work group with the bot as admin; null = no group message. */
  teamChatId: number | null;
  /** Optional family group: the pickup question also goes there with buttons. */
  familyChatId: number | null;
  daycare: { name: string; lat: number; lon: number; radiusM: number };
  urgent: UrgencyRules;
  /** Sent as her to people who write during quiet mode. */
  quietReply: string;
  /** Telegram HTML widget for the pickup card (Bot API 10.4). Off: inline buttons. */
  widgets: boolean;
  /** Live location older than this counts as lost. */
  lostAfterMin: number;
  /**
   * Her private chats the app may act in (quiet-mode replies, decisions on the lens). null = every
   * chat she connected. Live test 23.11: messages from a chat outside the test reached the bot.
   */
  businessChats?: number[] | null;
}

export interface Core {
  api: BotApi;
  clock: Clock;
  planner: Planner;
  roster: Roster;
  lens: LensHub;
  config: DayConfig;
  /** One line per event: ids, types and lengths only, never message text. */
  log: (line: string) => void;
  /** Runs `fn` after `ms` of real time (a frame that stays a moment, e.g. "Sent ✓"). Default setTimeout. */
  later?: (ms: number, fn: () => void) => void;
}

export function runLater(core: Core, ms: number, fn: () => void): void {
  if (core.later) return core.later(ms, fn);
  const t = setTimeout(fn, ms);
  t.unref?.();
}
