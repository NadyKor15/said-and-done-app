// Lane CT2511-SDCODE: names come from the config, "Sent ✓ · <name>" on the lens for one person,
// and log lines that count every send and every card edit.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../server/src/config.ts';
import { FakeClock } from '../server/src/core/clock.ts';
import { ownerHint, SaidAndDone, welcomeText, type KidConfig } from '../server/src/core/day.ts';
import { LensHub } from '../server/src/core/lens-hub.ts';
import { checkLayout, layoutFrame } from '../server/src/core/lens.ts';
import { SENT_HOLD_MS } from '../server/src/core/moments/assign.ts';
import { RulePlanner } from '../server/src/core/planner.ts';
import { Roster, type PersonConfig } from '../server/src/core/roster.ts';
import { DEMO_DATE, demoConfig, demoPeople, OWNER, PHRASE_930 } from '../server/src/demo/day.ts';
import { UpdateFactory, person } from '../server/src/demo/updates.ts';
import { MemoryBotApi } from '../server/src/fake/memory-bot-api.ts';
import { previewStates } from '../server/src/http.ts';
import { lastFrame, setup, USERS } from './helpers.ts';

const EXAMPLE = JSON.parse(readFileSync(new URL('../said-and-done.example.json', import.meta.url), 'utf8')) as Record<string, any>;

/** A day with the given people and kids, like the live config (not the demo's). */
function day(opts: { people?: PersonConfig[]; kids?: KidConfig[] } = {}) {
  const clock = new FakeClock(`${DEMO_DATE}T15:00:00-05:00`);
  const api = new MemoryBotApi(clock);
  const lens = new LensHub(clock);
  const log: string[] = [];
  const app = new SaidAndDone(
    { api, clock, planner: new RulePlanner(), roster: new Roster(opts.people ?? demoPeople()), lens, config: demoConfig(), log: (l) => log.push(l) },
    { kids: opts.kids },
  );
  return { clock, api, lens, log, app, f: new UpdateFactory(clock) };
}

describe('names from the config, not from code', () => {
  it('her /start hint and the family welcome name the config kid (Ronan) and the first team member', async () => {
    const d = day({ kids: [{ name: 'Ronan', aliases: ['Ронан'] }] });
    await d.app.handleUpdate(d.f.text(OWNER, '/start'));
    expect(d.api.last(OWNER.id)!.text).toBe(ownerHint('Oleg', 'Ronan'));
    expect(d.api.last(OWNER.id)!.text).toContain('"Who picks up Ronan at 4:30?"');
    const mike = demoPeople().find((p) => p.key === 'mike')!;
    await d.app.handleUpdate(d.f.start(USERS.Mike!, mike.startCode));
    expect(d.api.last(USERS.Mike!.id)!.text).toBe('Hi Mike! Nadya added you to Said & Done. You\'ll get short family requests, like "Who picks up Ronan?" here.');
    const oleg = demoPeople().find((p) => p.key === 'oleg')!;
    await d.app.handleUpdate(d.f.start(USERS.Oleg!, oleg.startCode));
    expect(d.api.last(USERS.Oleg!.id)!.text).toBe("Hi Oleg! Nadya added you to Said & Done. You'll get short work tasks with one button to answer here.");
  });

  it('renaming a person in the config (Mike → Mikey, same key) changes every text, nothing else to edit', async () => {
    const people = demoPeople().map((p) => (p.key === 'mike' ? { ...p, name: 'Mikey' } : p));
    const d = day({ people, kids: [{ name: 'Ronan', aliases: [] }] });
    const misha = people.find((p) => p.key === 'mike')!;
    await d.app.handleUpdate(d.f.start(USERS.Mike!, misha.startCode));
    expect(d.api.last(USERS.Mike!.id)!.text).toMatch(/^Hi Mikey! .*"Who picks up Ronan\?"/);
    await d.app.handleUpdate(d.f.text(OWNER, 'Who picks up Ronan at 4:30?')); // the config name
    const card = d.api.last(USERS.Mike!.id)!;
    expect(card.text).toBe('Ronan at 4:30 – no one to pick up');
    const cbData = card.data.find((x) => x.startsWith('pk:take'))!;
    await d.app.handleUpdate(d.f.press(USERS.Mike!, { chatId: card.chatId, messageId: card.messageId }, cbData));
    expect(d.api.last(OWNER.id)!.text).toBe('Mikey is picking up Ronan ✓');
    expect(d.lens.state().frame).toEqual({ kind: 'pickup', kid: 'Ronan', at: '4:30', taker: 'Mikey' });
  });

  it('an old config without kids[] still loads and works; the texts just name no kid', async () => {
    const { kids: _drop, ...old } = EXAMPLE;
    const cfg = parseConfig(old);
    expect(cfg.kids).toEqual([]);
    expect(parseConfig(EXAMPLE).kids).toEqual([{ name: 'Ronan', aliases: ['Ронан', 'Ронана'] }]);
    const d = day({ people: cfg.people, kids: cfg.kids });
    await d.app.handleUpdate(d.f.text(person(cfg.day.owner.telegramId, 'Nadya'), '/start'));
    // the owner of this day is the demo's (1001 = the example's owner id too)
    expect(d.api.last(OWNER.id)!.text).toBe(ownerHint('Oleg', undefined));
    expect(welcomeText({ name: 'Mike', circle: 'family' }, 'Nadya', undefined)).toContain('"Who picks up today?"');
    // pickup works as before: the name she says is used as is
    const mike = cfg.people.find((p) => p.key === 'mike')!;
    await d.app.handleUpdate(d.f.start(USERS.Mike!, mike.startCode));
    await d.app.handleUpdate(d.f.text(OWNER, 'Who picks up Ronan at 4:30?'));
    expect(d.lens.state().frame).toEqual({ kind: 'pickup', kid: 'Ronan', at: '4:30', taker: null });
  });

  it('a kid without a name is refused', () => {
    expect(() => parseConfig({ ...EXAMPLE, kids: [{ aliases: ['x'] }] })).toThrow(/each kid needs a name/);
    expect(() => parseConfig({ ...EXAMPLE, kids: 'Ronan' })).toThrow(/kids must be a list/);
  });

  it('widget preview samples take the config names; without a config they are the sample day', () => {
    const s = previewStates({ kid: 'Ronan', place: 'Daycare', family: ['Mikey', 'Grandma', 'Nanny'] });
    expect(s.open!.state).toMatchObject({ kid: 'Ronan', also: 'Also sent to Mikey and Nanny' });
    expect(s.mine!.state).toMatchObject({ who: 'Mikey', also: 'Also sent to Grandma and Nanny' });
    expect(s.mine!.viewer.first_name).toBe('Mikey');
    expect(s.taken!.state!.also).toBe('Grandma · Nanny · Mikey see the same');
    expect(previewStates().open!.state).toMatchObject({ kid: 'Ronan', also: 'Also sent to Mike and Nanny' });
  });

  it('guard: no person or kid name is written in the production code (only demo, probes, fakes, comments)', () => {
    const root = fileURLToPath(new URL('../server/src/', import.meta.url));
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) {
          if (!['demo', 'probes', 'fake'].includes(e.name)) walk(p);
        } else if (p.endsWith('.ts')) files.push(p);
      }
    };
    walk(root);
    expect(files.length).toBeGreaterThan(20); // must-light: the walk sees the tree
    const names = /\b(Ronan|Mike|Mikey|Oleg|Anya|Grandma|Nanny)\b/;
    const hits: string[] = [];
    for (const f of files) {
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          const code = line.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '').replace(/\/\*.*?\*\//g, '');
          if (names.test(code)) hits.push(`${f.slice(root.length)}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
    // must-light on synthetic text: the same check does see a name in code
    expect(names.test("const kid = 'Ronan';".replace(/\/\/.*$/, ''))).toBe(true);
  });
});

describe('cold start: one person → "Sent ✓ · <name>" on the lens, then the summary', () => {
  it('a tap sends; the lens says Sent ✓ · Oleg; after the hold it shows the team summary', async () => {
    const timers: Array<{ ms: number; fn: () => void }> = [];
    const s = await setup({ later: (ms, fn) => void timers.push({ ms, fn }) });
    await s.app.handleUpdate(s.f.text(OWNER, 'Oleg, call Jane about the shipment'));
    expect(lastFrame(s)).toMatchObject({ kind: 'confirm', title: 'Ready to send', lines: ['Oleg', 'tap: send'] });
    await s.lens.act('click');
    expect(s.api.last(USERS.Oleg!.id)!.text).toMatch(/^From Nadya, only for you:\nCall Jane about the shipment/);
    const sent = lastFrame(s);
    expect(sent).toMatchObject({ kind: 'notice', icon: 'chat', title: 'Sent ✓ · Oleg' });
    expect(checkLayout(layoutFrame(sent))).toEqual([]);
    expect(timers.map((t) => t.ms)).toEqual([SENT_HOLD_MS]);
    timers[0]!.fn();
    expect(lastFrame(s)).toMatchObject({ kind: 'team', lines: ['Oleg: silent'], tap: 'tap: remind Oleg' });
  });

  it('a tap during "Sent ✓" skips to the summary and reminds no one; the late timer changes nothing', async () => {
    const timers: Array<() => void> = [];
    const s = await setup({ later: (_ms, fn) => void timers.push(fn) });
    await s.app.handleUpdate(s.f.text(OWNER, 'Oleg, call Jane about the shipment'));
    await s.lens.act('click');
    const before = s.api.chat(USERS.Oleg!.id).length;
    await s.lens.act('click');
    expect(lastFrame(s)).toMatchObject({ kind: 'team', tap: 'tap: remind Oleg' });
    expect(s.api.chat(USERS.Oleg!.id)).toHaveLength(before);
    const seq = s.lens.state().seq;
    timers[0]!();
    expect(s.lens.state().seq).toBe(seq);
  });

  it('if another moment took the lens meanwhile, the timer does not take it back', async () => {
    const timers: Array<() => void> = [];
    const s = await setup({ later: (_ms, fn) => void timers.push(fn) });
    await s.app.handleUpdate(s.f.text(OWNER, 'Oleg, call Jane about the shipment'));
    await s.lens.act('click');
    await s.app.handleUpdate(s.f.text(OWNER, 'Who picks up Ronan at 4:30?'));
    timers[0]!();
    expect(lastFrame(s)).toMatchObject({ kind: 'pickup', kid: 'Ronan' });
  });

  it('group + people (the 9:30 phrase) goes straight to the summary, no timer', async () => {
    const timers: Array<() => void> = [];
    const s = await setup({ later: (_ms, fn) => void timers.push(fn) });
    await s.app.handleUpdate(s.f.text(OWNER, PHRASE_930));
    await s.lens.act('click');
    expect(lastFrame(s)).toMatchObject({ kind: 'team', lines: ['Silent: Oleg, Anya'] });
    expect(timers).toHaveLength(0);
  });

  it('one person who has not joined: nothing went, so no "Sent ✓"', async () => {
    const timers: Array<() => void> = [];
    const s = await setup({ joined: ['Anya'], later: (_ms, fn) => void timers.push(fn) });
    await s.app.handleUpdate(s.f.text(OWNER, 'Oleg, call Jane about the shipment'));
    await s.lens.act('click');
    expect(lastFrame(s).kind).toBe('team');
    expect(timers).toHaveLength(0);
  });
});

describe('log lines for the tech part: every send and every card edit, counted from what happened', () => {
  it('9:30: "3 sends" = group + Oleg + Anya, one line each with the message id; no text in the log', async () => {
    const s = await setup();
    await s.app.handleUpdate(s.f.text(OWNER, PHRASE_930));
    await s.lens.act('click');
    const sends = s.log.filter((l) => /^assign: round 1 send \d → /.test(l));
    expect(sends.map((l) => l.replace(/, msg \d+$/, ''))).toEqual(['assign: round 1 send 1 → work group', 'assign: round 1 send 2 → oleg (private)', 'assign: round 1 send 3 → anya (private)']);
    expect(s.log).toContain('assign: round 1: 3 sends');
    expect(s.api.callsOf('sendMessage').filter((c) => c.params.reply_markup && !String(c.params.text).startsWith('Ready'))).toHaveLength(3);
    expect(s.log.join('\n')).not.toMatch(/clinic|Jane|courier/);
  });

  it('15:05: one edit line per card and her status, the count equals the editMessageText calls', async () => {
    const s = await setup();
    await s.app.handleUpdate(s.f.text(OWNER, 'Who picks up Ronan at 4:30?'));
    const before = s.api.callsOf('editMessageText').length;
    const b = s.button(USERS.Mike!.id, 'pk:take');
    await s.app.handleUpdate(s.f.press(USERS.Mike!, b, b.data));
    const edits = s.api.callsOf('editMessageText').length - before;
    const lines = s.log.filter((l) => /^pickup: round 1 edit \d+ → /.test(l)).map((l) => l.replace(/, msg \d+$/, ''));
    expect(lines).toEqual(['pickup: round 1 edit 1 → mike card (took it)', 'pickup: round 1 edit 2 → grandma card', 'pickup: round 1 edit 3 → nanny card', 'pickup: round 1 edit 4 → her status']);
    expect(edits).toBe(4);
    expect(s.log).toContain('pickup: round 1: 4 edits');
  });
});
