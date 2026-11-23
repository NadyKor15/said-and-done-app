import { describe, expect, it, vi } from 'vitest';
import {
  ConsentPlanner,
  FallbackPlanner,
  LlmPlanner,
  PlannerOutputError,
  RulePlanner,
  proposeByRules,
  shortLabel,
  splitByRules,
  urgentByRules,
  urgentLine,
  type LlmProvider,
  type Planner,
  type TeamRef,
} from '../server/src/core/planner.ts';
import { fitLine, hasWord, joinNames, shorten } from '../server/src/core/text.ts';
import { NANNY_1502, OLEG_1310, PHRASE_930 } from '../server/src/demo/day.ts';

const TEAM: TeamRef[] = [
  { key: 'oleg', name: 'Oleg', aliases: ['Олег', 'Олегу'] },
  { key: 'anya', name: 'Anya', aliases: ['Аня', 'Ане'] },
  { key: 'max', name: 'Max', aliases: [] },
];

describe('RulePlanner.splitAssignments', () => {
  it('splits the 9:30 phrase into the group message and two personal tasks', () => {
    const plan = splitByRules(PHRASE_930, TEAM);
    expect(plan.broadcast).toBe("I'm at the clinic until 11, on Telegram. Main thing today: the shipment for Jane by 3 PM.");
    expect(plan.personal).toEqual([
      { key: 'oleg', text: "Call Jane yourself before 11. She is worried about the timeline, explain by voice why we're late and when it will be ready.", short: 'the call' },
      { key: 'anya', text: 'Courier at 12:00, check the samples by hand and send photos to the client.', short: 'the courier' },
    ]);
  });

  it('understands the Russian phrase from the approved day', () => {
    const plan = splitByRules('Всем: я в поликлинике до 11, на связи в Telegram. Олегу лично: позвони Джейн до 11, объясни сроки. Ане лично: в 12:00 курьер, проверь образцы руками', TEAM);
    expect(plan.broadcast).toBe('Я в поликлинике до 11, на связи в Telegram.');
    expect(plan.personal.map((p) => [p.key, p.short])).toEqual([
      ['oleg', 'the call'],
      ['anya', 'the courier'],
    ]);
    expect(plan.personal[1]!.text).toBe('В 12:00 курьер, проверь образцы руками.');
  });

  it('no names → the whole phrase goes to the group; a name mid-sentence is not a marker', () => {
    expect(splitByRules('Running 10 minutes late, Max will start without me', TEAM)).toEqual({
      broadcast: 'Running 10 minutes late, Max will start without me.',
      personal: [],
    });
  });

  it('"Tell X," works and two lines for one person are merged', () => {
    const plan = splitByRules('Tell Max, book the room. Max: and order lunch', TEAM);
    expect(plan.broadcast).toBeNull();
    expect(plan.personal).toEqual([{ key: 'max', text: 'Book the room. And order lunch.', short: 'the task' }]);
  });

  it('short labels', () => {
    expect(shortLabel('позвони Джейн')).toBe('the call');
    expect(shortLabel('Prepare the report')).toBe('the report');
    expect(shortLabel('Water the plants')).toBe('the task');
  });
});

describe('RulePlanner.proposeReplies', () => {
  it('the 13:10 message → "Jane: ship Dec 5 if 5% off" with Yes / No / 3%', () => {
    const p = proposeByRules({ from: 'Oleg', text: OLEG_1310 })!;
    expect(p.summary).toBe('Jane: ship Dec 5 if 5% off');
    expect(p.options.map((o) => o.label)).toEqual(['Yes', 'No', '3%']);
    expect(p.options[2]!.reply).toBe('Offer Jane 3% off for Dec 5.');
    expect(p.options[0]!.reply).toBe('Yes, agree to Dec 5 with 5% off.');
  });

  it('a plain question gets Yes / No / Later; a statement needs no decision', () => {
    const p = proposeByRules({ from: 'Max', text: 'Can we move the standup to 10? The room is busy.' })!;
    expect(p.options.map((o) => o.label)).toEqual(['Yes', 'No', 'Later']);
    expect([...p.summary].length).toBeLessThanOrEqual(30);
    expect(p.summary.startsWith('Max: ')).toBe(true);
    expect(proposeByRules({ from: 'Max', text: 'Thanks, done.' })).toBeNull();
  });

  it('"We can…" is not taken for a person', () => {
    const p = proposeByRules({ from: 'Oleg', text: 'We can ship if we give 10% off, ok?' })!;
    expect(p.summary.startsWith('Oleg: ')).toBe(true);
    expect(p.options.map((o) => o.label)).toEqual(['Yes', 'No', 'Later']);
  });
});

describe('urgency', () => {
  const rules = { people: ['Grandma'], words: ['urgent', 'срочно'] };
  it('by word (any sender) or by person', () => {
    expect(urgentByRules({ from: 'Nanny', text: NANNY_1502 }, rules)).toBe(true);
    expect(urgentByRules({ from: 'Nanny', text: 'Срочно: перезвони' }, rules)).toBe(true);
    expect(urgentByRules({ from: 'grandma', text: 'Hi' }, rules)).toBe(true);
    expect(urgentByRules({ from: 'Sarah', text: 'Not urgently needed, insurgent' }, rules)).toBe(false);
  });

  it('the lens line drops the urgent word and keeps the first clause', () => {
    expect(urgentLine(NANNY_1502, rules.words)).toBe('Daycare closes today at 4:30');
    expect(urgentLine('urgent!! Ronan has a fever. Call me', rules.words)).toBe('Ronan has a fever');
  });
});

describe('text helpers', () => {
  it('fit, shorten, join, whole words', () => {
    expect(fitLine('x'.repeat(31))).toBe(`${'x'.repeat(29)}…`);
    expect(shorten('Daycare closes today at 4:30, not 5:30, sorry')).toBe('Daycare closes today at 4:30');
    expect(shorten('a'.repeat(40))).toHaveLength(30);
    expect(joinNames(['Grandma', 'Nanny'])).toBe('Grandma and Nanny');
    expect(hasWord('URGENT: x', 'urgent')).toBe(true);
    expect(hasWord('insurgent', 'urgent')).toBe(false);
  });
});

function provider(reply: string | (() => string)): LlmProvider & { complete: ReturnType<typeof vi.fn> } {
  return { name: 'fake', complete: vi.fn(async () => (typeof reply === 'string' ? reply : reply())) };
}

describe('LlmPlanner (any provider, output checked)', () => {
  it('parses a valid split and maps names (aliases too) to people', async () => {
    const p = provider('```json\n{"broadcast":"At the clinic until 11.","personal":[{"name":"Олегу","text":"Call Jane.","short":"the call"}]}\n```');
    const plan = await new LlmPlanner(p).splitAssignments('…', TEAM);
    expect(plan).toEqual({ broadcast: 'At the clinic until 11.', personal: [{ key: 'oleg', text: 'Call Jane.', short: 'the call' }] });
    const req = p.complete.mock.calls[0]![0];
    expect(JSON.parse(req.user).team).toContainEqual(['Oleg', 'Олег', 'Олегу']);
  });

  it('rejects broken output: not JSON, unknown name, wrong option count, long label', async () => {
    await expect(new LlmPlanner(provider('sure!')).splitAssignments('x', TEAM)).rejects.toThrow(PlannerOutputError);
    await expect(new LlmPlanner(provider('{"broadcast":null,"personal":[{"name":"Bob","text":"x"}]}')).splitAssignments('x', TEAM)).rejects.toThrow(/not in the team/);
    await expect(new LlmPlanner(provider('{"needsDecision":true,"summary":"s","options":[{"label":"Yes","reply":"y"}]}')).proposeReplies({ from: 'Oleg', text: '?' })).rejects.toThrow(/need 3 options/);
    await expect(
      new LlmPlanner(provider('{"needsDecision":true,"summary":"s","options":[{"label":"Absolutely","reply":"y"},{"label":"No","reply":"n"},{"label":"3%","reply":"c"}]}')).proposeReplies({ from: 'Oleg', text: '?' }),
    ).rejects.toThrow(/label longer than 5/);
    expect(await new LlmPlanner(provider('{"needsDecision":false}')).proposeReplies({ from: 'Oleg', text: 'ok' })).toBeNull();
  });

  it('isUrgent: rules first (no model call), then the model', async () => {
    const p = provider('{"urgent":false}');
    const llm = new LlmPlanner(p);
    expect(await llm.isUrgent({ from: 'Nanny', text: NANNY_1502 }, { people: [], words: ['urgent'] })).toBe(true);
    expect(p.complete).not.toHaveBeenCalled();
    expect(await llm.isUrgent({ from: 'Nanny', text: 'Ronan has a fever' }, { people: [], words: ['urgent'] })).toBe(false);
    expect(p.complete).toHaveBeenCalledTimes(1);
  });
});

describe('FallbackPlanner and ConsentPlanner', () => {
  it('a failing model falls back to the rules and logs the method, not the text', async () => {
    const log: string[] = [];
    const planner = new FallbackPlanner(new LlmPlanner(provider('nope')), new RulePlanner(), (l) => log.push(l));
    const plan = await planner.splitAssignments(PHRASE_930, TEAM);
    expect(plan.personal).toHaveLength(2);
    expect(log).toEqual(['planner splitAssignments: primary failed (PlannerOutputError), using rules']);
    expect(log.join()).not.toContain('clinic');
  });

  it('other people’s messages reach the model only with their consent', async () => {
    const own = { splitAssignments: vi.fn(), proposeReplies: vi.fn(async () => null), isUrgent: vi.fn(async () => false) } as unknown as Planner;
    const rules = new RulePlanner();
    const planner = new ConsentPlanner({ own, rules, hasConsent: (from) => from === 'Max' });
    const fromOleg = await planner.proposeReplies({ from: 'Oleg', text: OLEG_1310 });
    expect(fromOleg?.summary).toBe('Jane: ship Dec 5 if 5% off'); // rules on the server
    expect(own.proposeReplies).not.toHaveBeenCalled();
    await planner.proposeReplies({ from: 'Max', text: 'ok?' });
    expect(own.proposeReplies).toHaveBeenCalledTimes(1);
    await planner.isUrgent({ from: 'Oleg', text: 'x' }, { people: [], words: [] });
    expect(own.isUrgent).not.toHaveBeenCalled();
    await planner.splitAssignments('her own words', TEAM);
    expect(own.splitAssignments).toHaveBeenCalledTimes(1);
  });
});
