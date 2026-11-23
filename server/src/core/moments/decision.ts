// 13:10 · Decision. Oleg writes to her; the planner prepares three replies; the lens shows
// "Oleg is waiting · Jane: ship Dec 5 if 5% off · Yes No 3%"; a swipe moves the choice and a
// tap sends it as her through the business connection (only within 24 h of his message).

import type { Core } from '../context.ts';
import { blockerText, type BusinessLink } from '../business.ts';
import type { LensAction, LensOwner } from '../lens-hub.ts';
import type { LensFrame } from '../lens.ts';
import type { ReplyProposal } from '../planner.ts';
import { sendAsOwner, sendText } from '../tg.ts';
import { shorten } from '../text.ts';

interface Pending {
  connectionId: string;
  chatId: number;
  from: string;
  proposal: ReplyProposal;
  selected: number;
}

export class DecisionMoment implements LensOwner {
  readonly id = 'decision';
  private readonly core: Core;
  private readonly business: BusinessLink;
  private pending: Pending | null = null;

  constructor(core: Core, business: BusinessLink) {
    this.core = core;
    this.business = business;
  }

  get current(): Readonly<Pending> | null {
    return this.pending;
  }

  /** Returns true if the message asked for a decision and is now on the lens. */
  async onIncoming(input: { connectionId: string; chatId: number; from: string; text: string }): Promise<boolean> {
    const proposal = await this.core.planner.proposeReplies({ from: input.from, text: input.text });
    if (!proposal) return false;
    this.pending = { connectionId: input.connectionId, chatId: input.chatId, from: input.from, proposal, selected: 0 };
    this.core.lens.show(this.frame(this.pending), this, this.hint(this.pending));
    this.core.log(`decision: ${proposal.options.length} options for chat ${input.chatId}`);
    return true;
  }

  private frame(p: Pending): LensFrame {
    return { kind: 'decision', from: p.from, summary: p.proposal.summary, options: p.proposal.options.map((o) => o.label), selected: p.selected };
  }

  private hint(p: Pending): string {
    return `tap: send ${p.proposal.options[p.selected]!.label}`;
  }

  async onLens(action: LensAction): Promise<void> {
    const p = this.pending;
    if (!p) return;
    if (action === 'click') {
      await this.choose(p.selected);
      return;
    }
    const last = p.proposal.options.length - 1;
    p.selected = action === 'down' ? Math.min(last, p.selected + 1) : Math.max(0, p.selected - 1);
    this.core.lens.refresh(this.id, this.frame(p), this.hint(p));
  }

  /** Sends option `index` as her. Returns 'sent' or the reason it could not. */
  async choose(index: number): Promise<string> {
    const p = this.pending;
    if (!p) return 'nothing pending';
    const option = p.proposal.options[index];
    if (!option) return 'no such option';
    const { api, clock, config, lens } = this.core;
    const blocker = this.business.replyBlocker(p.connectionId, p.chatId, clock.now());
    this.pending = null;
    if (blocker) {
      const text = blockerText(blocker, p.from);
      lens.show({ kind: 'notice', icon: 'chat', title: "Can't reply as you", lines: text.lens }, null);
      await sendText(api, config.owner.telegramId, text.message);
      this.core.log(`decision: not sent (${blocker})`);
      return blocker;
    }
    await sendAsOwner(api, p.connectionId, p.chatId, option.reply);
    lens.show({ kind: 'notice', icon: 'chat', title: `Replied to ${p.from} ✓`, lines: [shorten(option.reply)] }, null);
    this.core.log(`decision: sent option ${index + 1} to chat ${p.chatId}`);
    return 'sent';
  }
}
