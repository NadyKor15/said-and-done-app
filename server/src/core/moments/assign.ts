// 9:30 · Tasks. Her phrase → one message to the work group with "Got it" and a count,
// personal tasks in private chats with "I'll take it". She confirms first (Telegram button
// or a tap). The lens keeps "Team: 8 of 10 got it · Oleg took the call · Anya: silent";
// a tap reminds whoever is silent. A phrase for one person (no group) first shows
// "Sent ✓ · Oleg" for SENT_HOLD_MS, then the same summary.

import type { InlineKeyboard, TgCallbackQuery } from '../../telegram.ts';
import { runLater, type Core } from '../context.ts';
import { MINUTE } from '../clock.ts';
import type { LensAction, LensOwner } from '../lens-hub.ts';
import type { AssignmentPlan } from '../planner.ts';
import type { Person } from '../roster.ts';
import { answer, cb, editText, replyToPresser, sendText, type MessageRef } from '../tg.ts';
import { fitLine, joinNames } from '../text.ts';

export const REMIND_AGAIN_AFTER_MS = 10 * MINUTE;
/** How long the lens keeps "Sent ✓ · <name>" before the team summary (a tap skips it). */
export const SENT_HOLD_MS = 2500;

interface Task {
  person: Person;
  text: string;
  short: string;
  messages: MessageRef[];
  taken: boolean;
  remindedAt: number | null;
}

interface Round {
  n: number;
  broadcast: string | null;
  group: MessageRef | null;
  acked: Set<string>;
  tasks: Task[];
}

export class AssignMoment implements LensOwner {
  readonly id = 'assign';
  private readonly core: Core;
  private rounds = 0;
  private draft: { n: number; plan: AssignmentPlan; preview: MessageRef | null } | null = null;
  private round: Round | null = null;
  private view: 'confirm' | 'sent' | 'team' | null = null;

  constructor(core: Core) {
    this.core = core;
  }

  get current(): Readonly<Round> | null {
    return this.round;
  }

  private team(): Person[] {
    return this.core.roster.circle('team');
  }

  /** Her phrase → plan → preview to her + "Ready to send" on the lens. */
  async fromPhrase(phrase: string): Promise<void> {
    const { api, planner, config } = this.core;
    const plan = await planner.splitAssignments(
      phrase,
      this.team().map((p) => ({ key: p.key, name: p.name, aliases: p.aliases })),
    );
    if (!plan.broadcast && plan.personal.length === 0) {
      await sendText(api, config.owner.telegramId, `I did not find anything to send. Try "Everyone: …" or "${this.team()[0]?.name ?? 'Name'}: …".`);
      return;
    }
    const n = ++this.rounds;
    this.draft = { n, plan, preview: null };
    const keyboard: InlineKeyboard = {
      inline_keyboard: [[{ text: 'Send', callback_data: cb('as', 'send', n), style: 'success' }, { text: 'Cancel', callback_data: cb('as', 'cancel', n) }]],
    };
    this.draft.preview = await sendText(api, config.owner.telegramId, this.previewText(plan), keyboard);
    this.view = 'confirm';
    this.core.lens.show({ kind: 'confirm', title: 'Ready to send', lines: this.confirmLines(plan) }, this, 'send');
    this.core.log(`assign: draft ${n}, group ${plan.broadcast ? 'yes' : 'no'}, personal ${plan.personal.length}`);
  }

  private personOf(key: string): Person {
    const p = this.core.roster.byKey(key);
    if (!p) throw new Error(`planner returned unknown person ${key}`);
    return p;
  }

  private previewText(plan: AssignmentPlan): string {
    const lines = ['Ready to send:'];
    if (plan.broadcast) lines.push(this.core.config.teamChatId != null ? `Work chat: ${plan.broadcast}` : `Work chat (not connected): ${plan.broadcast}`);
    for (const t of plan.personal) lines.push(`${this.personOf(t.key).name} (only they see it): ${t.text}`);
    const missing = plan.personal.map((t) => this.personOf(t.key)).filter((p) => this.core.roster.chatOf(p) == null);
    if (missing.length) lines.push(`Not in the bot yet: ${joinNames(missing.map((p) => p.name))}. Send them their link first.`);
    return lines.join('\n\n');
  }

  private confirmLines(plan: AssignmentPlan): string[] {
    const names = plan.personal.map((t) => this.personOf(t.key).name);
    const who = plan.broadcast && this.core.config.teamChatId != null ? (names.length ? `Team + ${names.join(', ')}` : 'Team chat') : names.join(', ');
    const missing = plan.personal.map((t) => this.personOf(t.key)).filter((p) => this.core.roster.chatOf(p) == null);
    const lines = [fitLine(who)];
    if (missing.length) lines.push(fitLine(`Not in bot: ${missing.map((p) => p.name).join(', ')}`));
    lines.push('tap: send');
    return lines;
  }

  async onLens(action: LensAction): Promise<void> {
    if (action !== 'click') return;
    if (this.view === 'confirm' && this.draft) await this.send(this.draft.n);
    else if (this.view === 'sent' && this.round) this.showTeam(this.round);
    else if (this.view === 'team') await this.remind();
  }

  /** Sends the draft `n`. Returns false if it is not the current draft. */
  async send(n: number): Promise<boolean> {
    const draft = this.draft;
    if (!draft || draft.n !== n) return false;
    this.draft = null;
    const { api, config, roster } = this.core;
    const { plan } = draft;
    if (draft.preview) await editText(api, draft.preview, `Sent ✓\n\n${this.previewText(plan).replace(/^Ready to send:\n\n/, '')}`);
    const round: Round = { n, broadcast: plan.broadcast, group: null, acked: new Set(), tasks: [] };
    this.round = round;
    let sends = 0;
    if (plan.broadcast && config.teamChatId != null) {
      round.group = await sendText(api, config.teamChatId, this.groupText(round), this.ackKeyboard(n));
      sends += 1;
      this.core.log(`assign: round ${n} send ${sends} → work group, msg ${round.group.messageId}`);
    }
    for (const t of plan.personal) {
      const person = this.personOf(t.key);
      const task: Task = { person, text: t.text, short: t.short, messages: [], taken: false, remindedAt: null };
      round.tasks.push(task);
      const chat = roster.chatOf(person);
      if (chat != null) {
        const ref = await sendText(api, chat, this.taskText(task, false), this.takeKeyboard(n, person));
        task.messages.push(ref);
        sends += 1;
        this.core.log(`assign: round ${n} send ${sends} → ${person.key} (private), msg ${ref.messageId}`);
      }
    }
    this.core.log(`assign: round ${n} sent, group ${round.group ? round.group.messageId : 'none'}, dm ${round.tasks.filter((t) => t.messages.length).length}`);
    this.core.log(`assign: round ${n}: ${sends} send${sends === 1 ? '' : 's'}`);
    const only = !round.group && round.tasks.length === 1 && round.tasks[0]!.messages.length ? round.tasks[0]! : null;
    if (only) {
      // Cold start, one person: the lens first says it went, then the usual summary.
      this.view = 'sent';
      this.core.lens.show({ kind: 'notice', icon: 'chat', title: `Sent ✓ · ${only.person.name}`, lines: [only.short] }, this);
      runLater(this.core, SENT_HOLD_MS, () => {
        if (this.view !== 'sent' || this.round !== round) return;
        this.view = 'team';
        // refresh, not show: if another moment took the lens meanwhile, it keeps it.
        this.core.lens.refresh(this.id, this.teamFrame(round), this.tapHint(round));
      });
    } else {
      this.showTeam(round);
    }
    return true;
  }

  private showTeam(round: Round): void {
    this.view = 'team';
    this.core.lens.show(this.teamFrame(round), this, this.tapHint(round));
  }

  async cancel(n: number): Promise<boolean> {
    if (!this.draft || this.draft.n !== n) return false;
    const preview = this.draft.preview;
    this.draft = null;
    if (preview) await editText(this.core.api, preview, 'Cancelled. Nothing was sent.');
    this.view = null;
    this.core.lens.release(this.id);
    return true;
  }

  private groupText(round: Round): string {
    return `${round.broadcast}\n\n✓ ${round.acked.size} of ${this.team().length} got it`;
  }

  private taskText(task: Task, reminder: boolean): string {
    const owner = this.core.config.owner.name;
    return `${reminder ? `Reminder from ${owner}` : `From ${owner}, only for you`}:\n${task.text}`;
  }

  private ackKeyboard(n: number): InlineKeyboard {
    return { inline_keyboard: [[{ text: 'Got it', callback_data: cb('as', 'ack', n), style: 'success' }]] };
  }

  private takeKeyboard(n: number, person: Person): InlineKeyboard {
    return { inline_keyboard: [[{ text: 'I’ll take it', callback_data: cb('as', 'take', n, person.key), style: 'primary' }]] };
  }

  private silent(round: Round): Task[] {
    return round.tasks.filter((t) => !t.taken && t.messages.length > 0);
  }

  private remindable(round: Round): Task[] {
    const now = this.core.clock.now();
    return this.silent(round).filter((t) => t.remindedAt == null || now - t.remindedAt >= REMIND_AGAIN_AFTER_MS);
  }

  teamFrame(round: Round) {
    const took = round.tasks.filter((t) => t.taken);
    const silent = this.silent(round);
    const lines: string[] = [];
    if (took.length === 1) lines.push(`${took[0]!.person.name} took ${took[0]!.short}`);
    else if (took.length > 1) lines.push(`Took: ${took.map((t) => t.person.name).join(', ')}`);
    const quiet = silent.filter((t) => this.remindable(round).includes(t));
    const reminded = silent.filter((t) => !quiet.includes(t));
    if (quiet.length === 1) lines.push(`${quiet[0]!.person.name}: silent`);
    else if (quiet.length > 1) lines.push(`Silent: ${quiet.map((t) => t.person.name).join(', ')}`);
    if (reminded.length) lines.push(`Reminded: ${reminded.map((t) => t.person.name).join(', ')}`);
    return { kind: 'team' as const, acked: round.acked.size, expected: this.team().length, lines: lines.map((l) => fitLine(l)), tap: this.tapHint(round) };
  }

  private tapHint(round: Round): string | null {
    const r = this.remindable(round);
    if (!r.length) return null;
    return r.length === 1 ? `tap: remind ${r[0]!.person.name}` : `tap: remind ${r.length}`;
  }

  private refreshLens(round: Round): void {
    if (this.view === 'team' && this.round === round) this.core.lens.refresh(this.id, this.teamFrame(round), this.tapHint(round));
  }

  /** A tap on "remind": a new message to each silent person, with the same button. */
  async remind(): Promise<string[]> {
    const round = this.round;
    if (!round) return [];
    const targets = this.remindable(round);
    for (const task of targets) {
      const chat = this.core.roster.chatOf(task.person);
      if (chat == null) continue;
      task.messages.push(await sendText(this.core.api, chat, this.taskText(task, true), this.takeKeyboard(round.n, task.person)));
      task.remindedAt = this.core.clock.now();
    }
    this.core.log(`assign: reminded ${targets.length}`);
    this.refreshLens(round);
    return targets.map((t) => t.person.name);
  }

  async onCallback(cq: TgCallbackQuery, action: string, n: number, arg: string | null): Promise<void> {
    const { api, config, roster } = this.core;
    if (action === 'send' || action === 'cancel') {
      if (cq.from.id !== config.owner.telegramId) return answer(api, cq, 'Only the sender can do this.');
      const ok = action === 'send' ? await this.send(n) : await this.cancel(n);
      return answer(api, cq, ok ? (action === 'send' ? 'Sent ✓' : 'Cancelled') : 'Already done.');
    }
    const round = this.round;
    if (!round || round.n !== n) return answer(api, cq, 'This request is closed.');
    if (action === 'ack') {
      if (!round.group || cq.message?.message_id !== round.group.messageId || cq.message.chat.id !== round.group.chatId) {
        return answer(api, cq, 'This request is closed.');
      }
      const person = roster.match(cq.from);
      if (!person || person.circle !== 'team') {
        this.core.log(`assign: ack from user ${cq.from.id} not in the team list, not counted`);
        await replyToPresser(api, cq, 'Thanks! (You are not on the team list, so you are not counted.)');
        return;
      }
      if (person.telegramId === undefined) roster.bind(person, cq.from);
      if (round.acked.has(person.key)) {
        await replyToPresser(api, cq, 'Already counted ✓');
        return;
      }
      round.acked.add(person.key);
      await editText(api, round.group, this.groupText(round), this.ackKeyboard(round.n));
      await replyToPresser(api, cq, 'Noted ✓');
      this.refreshLens(round);
      return;
    }
    if (action === 'take') {
      const task = round.tasks.find((t) => t.person.key === arg);
      if (!task) return answer(api, cq, 'This request is closed.');
      if (cq.from.id !== task.person.telegramId) return answer(api, cq, `This one is for ${task.person.name}.`);
      if (task.taken) return answer(api, cq, 'Already yours ✓');
      task.taken = true;
      for (const m of task.messages) await editText(api, m, `${task.text}\n\n✓ You took it`);
      await answer(api, cq, `Thanks! ${config.owner.name} will see it.`);
      this.refreshLens(round);
      return;
    }
    return answer(api, cq);
  }
}
