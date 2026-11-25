// 15:05 · Who picks up Ronan? (the kid's name comes from config kids[]) Each family member gets "Ronan at 4:30 – no one to pick up" with
// "I'll take it" in their private chat with the bot (and the family group, if set). The first
// press wins, every card changes, the presser gets an ephemeral reply, the lens shows
// "Mike is picking up Ronan ✓". Then the approach moment follows Mike's live location.
//
// Cards are inline-button messages. The HTML widget path (Bot API 10.4) stays behind
// `config.widgets`: on 23.11 sendWidget answered 400 INPUT_MEDIA_WIDGET_NOT_ALLOWED for our bot,
// and if it is refused again the cards fall back to buttons.

import { TelegramError, type InlineKeyboard, type TgCallbackQuery, type TgWidgetQuery } from '../../telegram.ts';
import { PickupBoard, type Recipient } from '../../pickup.ts';
import { handleWidgetQuery, LOCATION_HINT, sendCards, syncCards, type SentCards } from '../../probes/widget.ts';
import type { Core } from '../context.ts';
import { timeLabel } from '../clock.ts';
import type { LensAction, LensOwner } from '../lens-hub.ts';
import type { Person } from '../roster.ts';
import { joinNames } from '../text.ts';
import { answer, cb, editText, replyToPresser, sendText, type MessageRef } from '../tg.ts';
import type { ApproachMoment } from './approach.ts';

interface Card {
  ref: MessageRef;
  /** null = the family group message */
  person: Person | null;
}

interface Round {
  n: number;
  kid: string;
  at: string | null;
  board: PickupBoard;
  cards: Card[];
  widget: SentCards | null;
  closed: boolean;
  /** Her own status line in the private chat with the bot: asked → taken → live → arrived. */
  ownerRef: MessageRef | null;
}

export interface PickupOptions {
  /** Loads the widget HTML only when the widget path is on. */
  widgetHtml?: () => string;
}

export class PickupMoment implements LensOwner {
  readonly id = 'pickup';
  private readonly core: Core;
  private readonly approach: ApproachMoment;
  private readonly opts: PickupOptions;
  private rounds = 0;
  private round: Round | null = null;

  constructor(core: Core, approach: ApproachMoment, opts: PickupOptions = {}) {
    this.core = core;
    this.approach = approach;
    this.opts = opts;
  }

  get current(): Readonly<Round> | null {
    return this.round;
  }

  private openText(kid: string, at: string | null): string {
    return `${kid} at ${at ?? 'pickup'} – no one to pick up`;
  }

  private openKeyboard(n: number): InlineKeyboard {
    return {
      inline_keyboard: [
        [{ text: 'I’ll take it', callback_data: cb('pk', 'take', n), style: 'primary' }],
        [{ text: 'Share live location', callback_data: cb('pk', 'loc', n) }],
      ],
    };
  }

  private takerKeyboard(n: number): InlineKeyboard {
    return { inline_keyboard: [[{ text: 'Share live location', callback_data: cb('pk', 'loc', n) }]] };
  }

  async start(kid: string, at: string | null): Promise<boolean> {
    const { api, roster, config, lens } = this.core;
    const family = roster.circle('family').filter((p) => roster.chatOf(p) != null);
    if (!family.length && config.familyChatId == null) {
      await sendText(api, config.owner.telegramId, 'No one from the family has opened the bot yet. Send them their links first.');
      return false;
    }
    const n = ++this.rounds;
    const recipients: Recipient[] = family.map((p) => ({ userId: roster.chatOf(p)!, name: p.name }));
    const round: Round = { n, kid, at, board: new PickupBoard({ kid, at: at ?? 'today', place: config.daycare.name, recipients }), cards: [], widget: null, closed: false, ownerRef: null };
    this.round = round;
    if (config.widgets && this.opts.widgetHtml) round.widget = await this.trySendWidgets(round, recipients);
    if (!round.widget) {
      for (const p of family) round.cards.push({ ref: await sendText(api, roster.chatOf(p)!, this.openText(kid, at), this.openKeyboard(n)), person: p });
    }
    if (config.familyChatId != null) {
      round.cards.push({ ref: await sendText(api, config.familyChatId, this.openText(kid, at), this.openKeyboard(n)), person: null });
    }
    const asked = [...family.map((p) => p.name), ...(config.familyChatId != null ? ['the family chat'] : [])];
    round.ownerRef = await sendText(api, config.owner.telegramId, `Asked ${joinNames(asked)}: who picks up ${kid}${at ? ` at ${at}` : ''}? Waiting…`);
    lens.show({ kind: 'pickup', kid, at: at ?? 'today', taker: null }, this);
    this.core.log(`pickup: round ${n} to ${family.length} people${config.familyChatId != null ? ' + family group' : ''}${round.widget ? ' (widgets)' : ''}`);
    return true;
  }

  private async trySendWidgets(round: Round, recipients: Recipient[]): Promise<SentCards | null> {
    try {
      const sent = await sendCards(
        this.core.api,
        { chatIds: recipients.map((r) => r.userId), html: this.opts.widgetHtml!(), kid: round.kid, at: round.at ?? 'today', place: this.core.config.daycare.name, time: () => this.clockText() },
        recipients,
      );
      round.board = sent.board;
      return sent;
    } catch (err) {
      if (err instanceof TelegramError && err.errorCode === 400) {
        this.core.log(`pickup: widgets refused (${err.description}), using buttons`);
        return null;
      }
      throw err;
    }
  }

  private clockText(): string {
    return timeLabel(this.core.clock.now(), this.core.config.timeZone);
  }

  async onCallback(cq: TgCallbackQuery, action: string, n: number): Promise<void> {
    const { api } = this.core;
    const round = this.round;
    if (!round || round.n !== n || round.closed) return answer(api, cq, 'This is already done ✓');
    if (action === 'loc') {
      await replyToPresser(api, cq, LOCATION_HINT);
      return;
    }
    if (action !== 'take') return answer(api, cq);
    const person = this.core.roster.match(cq.from);
    const me: Recipient = { userId: cq.from.id, name: person?.name ?? cq.from.first_name };
    const res = round.board.take(me);
    if (!res.ok) {
      await replyToPresser(api, cq, res.again ? 'You already took it ✓' : `${res.by.name} already took it`);
      return;
    }
    if (person && person.telegramId === undefined) this.core.roster.bind(person, cq.from);
    await this.afterTake(round, me);
    await replyToPresser(api, cq, `You’re picking up ${round.kid}${round.at ? ` at ${round.at}` : ''} ✓`);
  }

  async onWidgetQuery(q: TgWidgetQuery): Promise<string> {
    const round = this.round;
    if (!round?.widget || round.closed) {
      await this.core.api.call('answerWidgetQuery', { widget_query_id: q.id, data: 'error:closed' });
      return 'closed';
    }
    const before = round.board.takenBy;
    const line = await handleWidgetQuery(this.core.api, q, round.widget, this.clockText());
    const after = round.board.takenBy;
    if (!before && after) await this.afterTake(round, after);
    return line;
  }

  private async afterTake(round: Round, taker: Recipient): Promise<void> {
    const { api, roster, lens } = this.core;
    const takenText = `${taker.name} is picking up ${round.kid} ✓`;
    let edits = 0;
    const edited = (what: string, ref: MessageRef) => this.core.log(`pickup: round ${round.n} edit ${++edits} → ${what}, msg ${ref.messageId}`);
    for (const card of round.cards) {
      const who = card.person ? `${card.person.key} card` : 'family group card';
      if (card.person && roster.chatOf(card.person) === taker.userId) {
        await editText(api, card.ref, `You’re picking up ${round.kid}${round.at ? ` at ${round.at}` : ''} ✓`, this.takerKeyboard(round.n));
        edited(`${who} (took it)`, card.ref);
      } else {
        await editText(api, card.ref, takenText);
        edited(who, card.ref);
      }
    }
    if (round.ownerRef) {
      await editText(api, round.ownerRef, takenText);
      edited('her status', round.ownerRef);
    }
    lens.show({ kind: 'pickup', kid: round.kid, at: round.at ?? 'today', taker: taker.name }, this);
    const takerPerson = roster.byTelegramId(taker.userId) ?? roster.match({ id: taker.userId, first_name: taker.name });
    this.core.log(`pickup: taken by user ${taker.userId}`);
    this.core.log(`pickup: round ${round.n}: ${edits} edit${edits === 1 ? '' : 's'}${round.widget ? ' (+ widget cards)' : ''}`);
    if (!takerPerson) return; // someone outside the roster: no live tracking
    const others = round.board.recipients.filter((r) => r.userId !== taker.userId).map((r) => r.name);
    this.approach.expect({
      taker: takerPerson,
      kid: round.kid,
      others,
      tellFamily: (text, live) => this.tellFamily(round, taker.userId, text, live),
      close: () => {
        round.closed = true;
      },
    });
  }

  private async tellFamily(round: Round, takerId: number, text: string, live: { eta: number; prog: number }): Promise<void> {
    const { api, roster } = this.core;
    if (round.widget) await syncCards(api, round.board, round.widget.cards, this.clockText(), live);
    for (const card of round.cards) {
      if (card.person && roster.chatOf(card.person) === takerId) continue;
      await editText(api, card.ref, text);
    }
    if (round.ownerRef) await editText(api, round.ownerRef, text);
  }

  async onLens(_action: LensAction): Promise<void> {
    // The pickup frame only informs; the family answers in Telegram.
  }
}
