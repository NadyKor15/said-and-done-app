// Who is who. The Bot API cannot list the members of a group, so "who is silent" is counted
// against this list. A person becomes reachable in a private chat after /start (their own
// ?start=<code> link) or after the owner invites them through botinvite.

import type { TgUser } from '../telegram.ts';

export type Circle = 'team' | 'family';

export interface PersonConfig {
  /** Stable id inside the app, also used in callback data. [a-z0-9]{1,12} */
  key: string;
  name: string;
  circle: Circle;
  /** Other spellings in a phrase: "Олег", "Олегу". */
  aliases?: string[];
  telegramId?: number;
  username?: string;
  /** Payload of this person's ?start= link. */
  startCode?: string;
  /** Their messages may be sent to a language model (asked and agreed). Default false. */
  llmConsent?: boolean;
}

export interface Person extends PersonConfig {
  aliases: string[];
  /** Private chat with the bot is open (they pressed Start or were invited). */
  started: boolean;
}

const KEY = /^[a-z0-9]{1,12}$/;

/** Who has joined, kept across restarts (live test 23.11: after a restart Mike had to press Start again). */
export type RosterState = Record<string, { telegramId: number; started: boolean }>;

export interface RosterOptions {
  /** Called after every bind/join with the new state (the server writes it to a file). */
  onChange?: (state: RosterState) => void;
}

export class Roster {
  private readonly people: Person[];
  private readonly opts: RosterOptions;

  constructor(config: PersonConfig[], opts: RosterOptions = {}) {
    this.opts = opts;
    const keys = new Set<string>();
    this.people = config.map((p) => {
      if (!KEY.test(p.key)) throw new Error(`roster key "${p.key}" must be 1-12 of a-z 0-9`);
      if (keys.has(p.key)) throw new Error(`roster key "${p.key}" is used twice`);
      keys.add(p.key);
      return { ...p, aliases: p.aliases ?? [], started: false };
    });
  }

  all(): Person[] {
    return [...this.people];
  }

  circle(circle: Circle): Person[] {
    return this.people.filter((p) => p.circle === circle);
  }

  byKey(key: string): Person | undefined {
    return this.people.find((p) => p.key === key);
  }

  byTelegramId(id: number): Person | undefined {
    return this.people.find((p) => p.telegramId === id);
  }

  byStartCode(code: string): Person | undefined {
    return code ? this.people.find((p) => p.startCode === code) : undefined;
  }

  /** A name or alias as a whole word, any case. */
  byName(name: string): Person | undefined {
    const n = name.trim().toLowerCase();
    return this.people.find((p) => p.name.toLowerCase() === n || p.aliases.some((a) => a.toLowerCase() === n));
  }

  /** Telegram user → person: by id, then username, then first name (only if one person matches). */
  match(user: Pick<TgUser, 'id' | 'first_name' | 'username'>): Person | undefined {
    const byId = this.byTelegramId(user.id);
    if (byId) return byId;
    if (user.username) {
      const u = user.username.toLowerCase();
      const byUser = this.people.find((p) => p.telegramId === undefined && p.username?.toLowerCase() === u);
      if (byUser) return byUser;
    }
    const first = user.first_name.trim().toLowerCase();
    const byFirst = this.people.filter(
      (p) => p.telegramId === undefined && (p.name.toLowerCase() === first || p.aliases.some((a) => a.toLowerCase() === first)),
    );
    return byFirst.length === 1 ? byFirst[0] : undefined;
  }

  /** Remembers the person's Telegram account (seen in a group); the private chat stays closed. */
  bind(person: Person, user: Pick<TgUser, 'id'>): void {
    const other = this.byTelegramId(user.id);
    if (other && other !== person) throw new Error(`Telegram user ${user.id} is already ${other.key}`);
    if (person.telegramId !== undefined && person.telegramId !== user.id) {
      throw new Error(`${person.key} is already Telegram user ${person.telegramId}`);
    }
    const changed = person.telegramId !== user.id;
    person.telegramId = user.id;
    if (changed) this.opts.onChange?.(this.snapshot());
  }

  /** Binds the account and marks the private chat with the bot open. */
  join(person: Person, user: Pick<TgUser, 'id'>): void {
    this.bind(person, user);
    if (!person.started) {
      person.started = true;
      this.opts.onChange?.(this.snapshot());
    }
  }

  snapshot(): RosterState {
    const state: RosterState = {};
    for (const p of this.people) if (p.telegramId !== undefined) state[p.key] = { telegramId: p.telegramId, started: p.started };
    return state;
  }

  /** Brings back a saved state; entries that clash with the config or with each other are skipped. */
  restore(state: RosterState): string[] {
    const skipped: string[] = [];
    for (const [key, s] of Object.entries(state)) {
      const person = this.byKey(key);
      const id = Number(s?.telegramId);
      const owner = Number.isFinite(id) ? this.byTelegramId(id) : undefined;
      if (!person || !Number.isFinite(id) || (person.telegramId !== undefined && person.telegramId !== id) || (owner && owner !== person)) {
        skipped.push(key);
        continue;
      }
      person.telegramId = id;
      person.started = Boolean(s.started);
    }
    return skipped;
  }

  /** Telegram id for a private-chat message, or null if the person has not started the bot. */
  chatOf(person: Person): number | null {
    return person.started && person.telegramId !== undefined ? person.telegramId : null;
  }
}
