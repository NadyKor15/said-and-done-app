// The planner turns words into actions: her phrase → messages per person, a colleague's
// question → three ready replies, an incoming message → urgent or not.
// RulePlanner is deterministic (tests, offline demo). LlmPlanner takes any provider; the model
// is chosen separately and no key lives here. ConsentPlanner makes sure that other people's
// messages reach a model only if that person agreed.

import { capitalize, escapeRegExp, fitLine, hasWord, shorten } from './text.ts';

export interface TeamRef {
  key: string;
  name: string;
  aliases: string[];
}

export interface PersonalTask {
  key: string;
  /** What the person receives. */
  text: string;
  /** For the lens: "Oleg took the call". */
  short: string;
}

export interface AssignmentPlan {
  /** One message to the whole work group, or null. */
  broadcast: string | null;
  personal: PersonalTask[];
}

export interface IncomingMessage {
  /** Display name of the sender ("Oleg"). */
  from: string;
  text: string;
}

export interface ReplyOption {
  /** On the lens, at most 5 characters: "Yes", "No", "3%". */
  label: string;
  /** Sent on her behalf when chosen. */
  reply: string;
}

export interface ReplyProposal {
  /** One lens line: "Jane: ship Dec 5 if 5% off". */
  summary: string;
  options: ReplyOption[];
}

export interface UrgencyRules {
  /** Always break through quiet mode. */
  people: string[];
  /** Break through from anyone. */
  words: string[];
}

export interface Planner {
  splitAssignments(phrase: string, team: TeamRef[]): Promise<AssignmentPlan>;
  /** null = the message does not ask for a decision. */
  proposeReplies(message: IncomingMessage): Promise<ReplyProposal | null>;
  isUrgent(message: IncomingMessage, rules: UrgencyRules): Promise<boolean>;
}

export const OPTION_LABEL_MAX = 5;
export const OPTION_COUNT = 3;

// ---------------------------------------------------------------- rules

const BROADCAST_LABELS = ['everyone', 'to everyone', 'the team', 'team', 'all', 'всем', 'команде', 'всей команде'];

const SHORT_LABELS: Array<[RegExp, string]> = [
  [/\bcall|звон/i, 'the call'],
  [/courier|курьер/i, 'the courier'],
  [/sample|образ/i, 'the samples'],
  [/meeting|встреч/i, 'the meeting'],
  [/report|отч[её]т/i, 'the report'],
];

export function shortLabel(task: string): string {
  return SHORT_LABELS.find(([re]) => re.test(task))?.[1] ?? 'the task';
}

function cleanSegment(text: string): string {
  const t = text
    .trim()
    .replace(/^["«“'„]+|["»”']+$/g, '')
    .replace(/[\s,;:—–-]+$/, '')
    .trim();
  if (!t) return '';
  const done = /[.!?…]$/.test(t) ? t : `${t}.`;
  return capitalize(done);
}

const MONTHS = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/i;
const DECISION = /\?|\b(decide|decision|ok to|okay to|should (?:we|i)|can (?:we|i)|what do i tell|agree|approve)\b|решени|соглас|что ответить|можно ли/i;

export class RulePlanner implements Planner {
  async splitAssignments(phrase: string, team: TeamRef[]): Promise<AssignmentPlan> {
    return splitByRules(phrase, team);
  }

  async proposeReplies(message: IncomingMessage): Promise<ReplyProposal | null> {
    return proposeByRules(message);
  }

  async isUrgent(message: IncomingMessage, rules: UrgencyRules): Promise<boolean> {
    return urgentByRules(message, rules);
  }
}

/** Verbs she gives an errand with. Used to read "Oleg call Jane" (no comma) as an address. */
export const ERRAND_VERBS = new Set(
  ('call meet send check buy pick bring take get book print answer reply pay order ship cancel move tell ask text ' +
    'email stay feed fix sign prepare confirm remind collect drop drive go come wait finish update post write find ' +
    'make put give help clean cook schedule review approve deliver return start stop phone ring grab handle sort ' +
    'arrange invite let keep watch look follow open close load').split(' '),
);

/**
 * Forms that speech to text writes for the base form because they SOUND almost the same: the regular past
 * ending (-ed / -d: "call Jane" heard as "called Jane") and a final d↔t ("send" heard as "sent").
 * Forms with a different vowel ("took", "wrote", "gave") are real past tense and are never read as errands.
 */
const SOUNDS_LIKE_BASE: Record<string, string> = { sent: 'send', spent: 'spend', lent: 'lend', built: 'build' };

/** The base form if `word` is an errand verb in any form, else null. */
export function errandBase(word: string): string | null {
  const w = word.toLowerCase();
  if (ERRAND_VERBS.has(w)) return w;
  if (SOUNDS_LIKE_BASE[w] && ERRAND_VERBS.has(SOUNDS_LIKE_BASE[w])) return SOUNDS_LIKE_BASE[w];
  for (const [end, add] of [['ed', ''], ['ed', 'e'], ['d', ''], ['ied', 'y'], ['ped', ''], ['ked', ''], ['ted', ''], ['ned', '']] as const) {
    if (w.length > end.length + 1 && w.endsWith(end)) {
      const stem = w.slice(0, -end.length) + add;
      if (ERRAND_VERBS.has(stem)) return stem;
    }
  }
  return null;
}

/**
 * Address forms without punctuation, at the start of the phrase or of a sentence, only for a roster name
 * or alias and only before an errand verb:
 *   "Oleg call Jane" / "Tell Anya print the labels" → "Oleg, call Jane" / "Tell Anya, print the labels";
 *   "Oleg called Jane" / "Oleg sent the invoice"   → "Oleg, call Jane" / "Oleg, send the invoice"
 * (right after the addressee a form that sounds like the base is read as the errand: speech to text writes
 * "called" for "call"). "Oleg is waiting", "Oleg took the call", "Mike already took it" stay as they are.
 */
export function markAddresses(phrase: string, labels: string[]): string {
  if (!labels.length) return phrase;
  const names = [...labels].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|');
  const re = new RegExp(`(^|[.!?;\\n]\\s*)((?:tell\\s+)?)(${names})[ \\t]+([\\p{L}']+)`, 'giu');
  return phrase.replace(re, (all, lead: string, tell: string, name: string, verb: string) => {
    const base = errandBase(verb);
    if (!base) return all;
    const word = base === verb.toLowerCase() ? verb : /^[A-Z]/.test(verb) ? capitalize(base) : base;
    return `${lead}${tell}${name}, ${word}`;
  });
}

export function splitByRules(phrase: string, team: TeamRef[], opts: { addressRules?: boolean } = {}): AssignmentPlan {
  const people = new Map<string, TeamRef>();
  for (const t of team) for (const label of [t.name, ...t.aliases]) people.set(label.toLowerCase(), t);
  if (opts.addressRules !== false) phrase = markAddresses(phrase, [...people.keys()]);
  const labels = [...BROADCAST_LABELS, ...people.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp);
  // A marker starts the phrase or a sentence: "Oleg: …", "Tell Anya, …", "Олегу лично: …".
  const marker = new RegExp(`(?:^|(?<=[.!?;\\n]))\\s*(?:tell\\s+)?(${labels.join('|')})(?:\\s+(?:personally|лично))?\\s*[:,—–-]\\s*`, 'giu');
  const found = [...phrase.matchAll(marker)];
  const broadcast: string[] = [];
  const personal = new Map<string, PersonalTask>();
  const head = cleanSegment(phrase.slice(0, found[0]?.index ?? phrase.length));
  if (head) broadcast.push(head);
  found.forEach((m, i) => {
    const end = found[i + 1]?.index ?? phrase.length;
    const text = cleanSegment(phrase.slice(m.index + m[0].length, end));
    if (!text) return;
    const label = m[1]!.toLowerCase();
    const person = people.get(label);
    if (!person) {
      broadcast.push(text);
      return;
    }
    const prev = personal.get(person.key);
    const merged = prev ? `${prev.text} ${text}` : text;
    personal.set(person.key, { key: person.key, text: merged, short: shortLabel(merged) });
  });
  return { broadcast: broadcast.length ? broadcast.join(' ') : null, personal: [...personal.values()] };
}

export function proposeByRules(message: IncomingMessage): ReplyProposal | null {
  const text = message.text.trim();
  if (!DECISION.test(text)) return null;
  const pctMatch = /(\d{1,2}(?:[.,]\d)?)\s*%/.exec(text);
  const who = /\b(?!(?:We|You|They|He|She|It|What|Can|Should)\b)([A-Z][a-z]+)\s+(?:will|wants|says|asks|agrees|is ready|can|would)\b/.exec(text)?.[1];
  const monthMatch = MONTHS.exec(text);
  const date = monthMatch ? `${capitalize(monthMatch[1]!.toLowerCase())} ${monthMatch[2]}` : null;
  const pct = pctMatch ? Number(pctMatch[1]!.replace(',', '.')) : null;
  if (pct !== null && who) {
    const action = /\bship|deliver/i.test(text) ? 'ship' : 'go';
    const summary = fitLine(date ? `${who}: ${action} ${date} if ${pct}% off` : `${who}: ${action} if ${pct}% off`);
    const counter = Math.max(1, Math.round(pct * 0.6));
    const options: ReplyOption[] = [
      { label: 'Yes', reply: `Yes, agree${date ? ` to ${date}` : ''} with ${pct}% off.` },
      { label: 'No', reply: `No, we can't give ${pct}% off. Keep the current terms.` },
    ];
    options.push(
      counter < pct
        ? { label: `${counter}%`, reply: `Offer ${who} ${counter}% off${date ? ` for ${date}` : ''}.` }
        : { label: 'Later', reply: 'Let me think, I will get back to you later today.' },
    );
    return { summary, options };
  }
  return {
    summary: fitLine(`${message.from}: ${shorten(text.split(/[.!?\n]/)[0] ?? text, 30 - message.from.length - 2)}`),
    options: [
      { label: 'Yes', reply: 'Yes, go ahead.' },
      { label: 'No', reply: "No, let's not." },
      { label: 'Later', reply: 'Let me think, I will get back to you later today.' },
    ],
  };
}

export function urgentByRules(message: IncomingMessage, rules: UrgencyRules): boolean {
  const byPerson = rules.people.some((p) => p.trim().toLowerCase() === message.from.trim().toLowerCase());
  return byPerson || rules.words.some((w) => hasWord(message.text, w));
}

/** The lens line for an urgent message: urgent words removed, first sentence, shortened. */
export function urgentLine(text: string, words: string[]): string {
  let t = text;
  for (const w of words) t = t.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(w)}(?=$|[^\\p{L}\\p{N}])`, 'giu'), '$1');
  t = t.replace(/^[\s:!,.—–-]+/, '');
  const first = t.split(/[.!?\n]/).find((s) => s.trim()) ?? t;
  return capitalize(shorten(first.trim()));
}

// ---------------------------------------------------------------- language model

export interface LlmRequest {
  system: string;
  user: string;
  maxTokens: number;
}

/** Any chat model behind one call. The model and its key are configured outside this module. */
export interface LlmProvider {
  readonly name: string;
  complete(request: LlmRequest): Promise<string>;
}

export class PlannerOutputError extends Error {
  constructor(method: string, reason: string) {
    super(`${method}: model output rejected (${reason})`);
    this.name = 'PlannerOutputError';
  }
}

const SPLIT_SYSTEM = [
  'You split one spoken phrase of a busy mother and manager into messages.',
  'Return JSON only: {"broadcast": string|null, "personal": [{"name": string, "text": string, "short": string}]}.',
  '"broadcast" is what the whole work team should read; "personal" are tasks for one named person.',
  'Use only names from the team list. Keep her words, fix only grammar. "short" is 2-3 words for a glasses display, like "the call".',
].join(' ');

const REPLIES_SYSTEM = [
  'A colleague wrote to a manager who is busy and wears smart glasses.',
  'Return JSON only: {"needsDecision": boolean, "summary": string, "options": [{"label": string, "reply": string}]}.',
  '"summary" is one line of at most 30 characters, like "Jane: ship Dec 5 if 5% off".',
  'Give exactly 3 options; "label" is at most 5 characters (like "Yes", "No", "3%"); "reply" is the short message sent as her.',
].join(' ');

const URGENT_SYSTEM = 'Is this message urgent enough to interrupt a client meeting (a child, safety, a hard deadline today)? Return JSON only: {"urgent": boolean}.';

function parseJsonObject(method: string, raw: string): Record<string, unknown> {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new PlannerOutputError(method, 'no JSON object');
  try {
    const value: unknown = JSON.parse(raw.slice(start, end + 1));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PlannerOutputError(method, 'not an object');
    return value as Record<string, unknown>;
  } catch (err) {
    if (err instanceof PlannerOutputError) throw err;
    throw new PlannerOutputError(method, 'invalid JSON');
  }
}

function str(method: string, value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.trim()) throw new PlannerOutputError(method, `${field} missing`);
  if ([...value].length > max) throw new PlannerOutputError(method, `${field} longer than ${max}`);
  return value.trim();
}

export class LlmPlanner implements Planner {
  private readonly provider: LlmProvider;

  constructor(provider: LlmProvider) {
    this.provider = provider;
  }

  async splitAssignments(phrase: string, team: TeamRef[]): Promise<AssignmentPlan> {
    const method = 'splitAssignments';
    const raw = await this.provider.complete({
      system: SPLIT_SYSTEM,
      user: JSON.stringify({ phrase, team: team.map((t) => [t.name, ...t.aliases]) }),
      maxTokens: 800,
    });
    const out = parseJsonObject(method, raw);
    const broadcast = out.broadcast == null ? null : str(method, out.broadcast, 'broadcast', 1000);
    if (!Array.isArray(out.personal)) throw new PlannerOutputError(method, 'personal is not a list');
    const personal: PersonalTask[] = [];
    for (const item of out.personal as Array<Record<string, unknown>>) {
      const name = str(method, item?.name, 'name', 64).toLowerCase();
      const person = team.find((t) => t.name.toLowerCase() === name || t.aliases.some((a) => a.toLowerCase() === name));
      if (!person) throw new PlannerOutputError(method, 'name not in the team');
      const text = str(method, item.text, 'text', 1000);
      const short = typeof item.short === 'string' && item.short.trim() && [...item.short].length <= 20 ? item.short.trim() : shortLabel(text);
      if (personal.some((p) => p.key === person.key)) throw new PlannerOutputError(method, 'same person twice');
      personal.push({ key: person.key, text, short });
    }
    if (!broadcast && personal.length === 0) throw new PlannerOutputError(method, 'empty plan');
    return { broadcast, personal };
  }

  async proposeReplies(message: IncomingMessage): Promise<ReplyProposal | null> {
    const method = 'proposeReplies';
    const raw = await this.provider.complete({ system: REPLIES_SYSTEM, user: JSON.stringify(message), maxTokens: 500 });
    const out = parseJsonObject(method, raw);
    if (typeof out.needsDecision !== 'boolean') throw new PlannerOutputError(method, 'needsDecision missing');
    if (!out.needsDecision) return null;
    const summary = str(method, out.summary, 'summary', 30);
    if (!Array.isArray(out.options) || out.options.length !== OPTION_COUNT) throw new PlannerOutputError(method, `need ${OPTION_COUNT} options`);
    const options = (out.options as Array<Record<string, unknown>>).map((o) => ({
      label: str(method, o?.label, 'label', OPTION_LABEL_MAX),
      reply: str(method, o?.reply, 'reply', 1000),
    }));
    return { summary, options };
  }

  async isUrgent(message: IncomingMessage, rules: UrgencyRules): Promise<boolean> {
    if (urgentByRules(message, rules)) return true;
    const out = parseJsonObject('isUrgent', await this.provider.complete({ system: URGENT_SYSTEM, user: JSON.stringify(message), maxTokens: 20 }));
    if (typeof out.urgent !== 'boolean') throw new PlannerOutputError('isUrgent', 'urgent missing');
    return out.urgent;
  }
}

/** Tries the primary planner; on any error logs the method and error class (never text) and uses the fallback. */
export class FallbackPlanner implements Planner {
  private readonly primary: Planner;
  private readonly fallback: Planner;
  private readonly log: (line: string) => void;

  constructor(primary: Planner, fallback: Planner, log: (line: string) => void) {
    this.primary = primary;
    this.fallback = fallback;
    this.log = log;
  }

  private async run<T>(method: string, a: () => Promise<T>, b: () => Promise<T>): Promise<T> {
    try {
      return await a();
    } catch (err) {
      this.log(`planner ${method}: primary failed (${err instanceof Error ? err.name : 'error'}), using rules`);
      return b();
    }
  }

  splitAssignments(phrase: string, team: TeamRef[]): Promise<AssignmentPlan> {
    return this.run('splitAssignments', () => this.primary.splitAssignments(phrase, team), () => this.fallback.splitAssignments(phrase, team));
  }

  proposeReplies(message: IncomingMessage): Promise<ReplyProposal | null> {
    return this.run('proposeReplies', () => this.primary.proposeReplies(message), () => this.fallback.proposeReplies(message));
  }

  isUrgent(message: IncomingMessage, rules: UrgencyRules): Promise<boolean> {
    return this.run('isUrgent', () => this.primary.isUrgent(message, rules), () => this.fallback.isUrgent(message, rules));
  }
}

/**
 * Her own words may go to `own` (a model). Someone else's message goes there only if that
 * person agreed (`hasConsent`); otherwise the rules handle it on the server.
 */
export class ConsentPlanner implements Planner {
  private readonly own: Planner;
  private readonly rules: Planner;
  private readonly hasConsent: (from: string) => boolean;

  constructor(opts: { own: Planner; rules: Planner; hasConsent: (from: string) => boolean }) {
    this.own = opts.own;
    this.rules = opts.rules;
    this.hasConsent = opts.hasConsent;
  }

  splitAssignments(phrase: string, team: TeamRef[]): Promise<AssignmentPlan> {
    return this.own.splitAssignments(phrase, team);
  }

  proposeReplies(message: IncomingMessage): Promise<ReplyProposal | null> {
    return (this.hasConsent(message.from) ? this.own : this.rules).proposeReplies(message);
  }

  isUrgent(message: IncomingMessage, rules: UrgencyRules): Promise<boolean> {
    return (this.hasConsent(message.from) ? this.own : this.rules).isUrgent(message, rules);
  }
}
