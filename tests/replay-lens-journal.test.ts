import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../server/src/core/clock.ts';
import { LensHub, type LensState } from '../server/src/core/lens-hub.ts';
import { checkLayout, layoutToText } from '../server/src/core/lens.ts';
import { checkJournal, parseJournal, replay, selectSeq, serveLens } from '../tools/replay-lens-journal.ts';

const repo = decodeURIComponent(new URL('..', import.meta.url).pathname).replace(/\/$/, '');
const SAMPLE = `${repo}/examples/lens-journal.sample.jsonl`;
const sample = () => parseJournal(readFileSync(SAMPLE, 'utf8'));

describe('tools/replay-lens-journal.ts on the made-up sample journal', () => {
  it('reads all 15 frames of the eight kinds, every logged layout equals today\'s layoutFrame', () => {
    const entries = sample();
    expect(entries.map((e) => e.seq)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(new Set(entries.map((e) => e.frame.kind))).toEqual(new Set(['idle', 'confirm', 'team', 'decision', 'quiet', 'pickup', 'approach', 'arrived']));
    expect(checkJournal(entries)).toEqual({ frames: 15, logged: 15, identical: 15, differ: [] });
  });

  it('replay shows each frame through LensHub: same layouts as logged, in order, with the logged gaps', async () => {
    const entries = sample();
    const lens = new LensHub(new FakeClock('2026-01-05T14:00:00Z'));
    const seen: LensState[] = [];
    lens.subscribe((s) => seen.push(s));
    const waits: number[] = [];
    const shown = await replay(entries, lens, { speed: 2, sleep: async (ms) => void waits.push(ms) });

    expect(shown).toHaveLength(15);
    expect(seen.map((s) => s.seq)).toEqual(shown.map((s) => s.seq));
    shown.forEach((s, i) => {
      expect(s.frame).toEqual(entries[i]!.frame);
      expect(s.tap).toBe(entries[i]!.tap);
      expect(JSON.stringify(s.layout)).toBe(JSON.stringify(entries[i]!.layout));
      expect(checkLayout(s.layout)).toEqual([]);
    });
    // Gaps of the sample (s): 6 3 40 5 120 2 600 90 60 3 300 60 60 45, played twice as fast.
    expect(waits).toEqual([6, 3, 40, 5, 120, 2, 600, 90, 60, 3, 300, 60, 60, 45].map((s) => (s * 1000) / 2));
    expect(layoutToText(shown[2]!.layout).join(' | ')).toBe('<team> Team: 0 of 2 got it | [▁▁▁▁▁▁▁▁▁▁] 0/2 | Silent: Dana, Theo | tap: remind 2');
    expect(layoutToText(shown[14]!.layout).join(' | ')).toBe('<car> Leo is with Chris ✓ | ━━━━━━━━━━━━━━ 5 min → arrived | Grandpa sees the same');
    expect(lens.ownerId).toBeNull();
  });

  it('a changed layout line is reported (must-differ control)', () => {
    const lines = readFileSync(SAMPLE, 'utf8').replace('"Grandpa sees the same"', '"Grandpa see the same"');
    expect(checkJournal(parseJournal(lines))).toMatchObject({ identical: 14, differ: [15] });
  });

  it('reads the time-prefixed lines of the 26 Nov logs and picks a seq range', () => {
    const json = readFileSync(SAMPLE, 'utf8').split('\n').filter((l) => l.startsWith('{'));
    const prefixed = json.map((l) => `14:00:00.000Z ${l}`).join('\n');
    const entries = parseJournal(prefixed);
    expect(entries).toEqual(sample());
    expect(selectSeq(entries, '12..14').map((e) => e.frame.kind)).toEqual(['approach', 'approach', 'approach']);
    expect(selectSeq(entries, '1').map((e) => e.frame.kind)).toEqual(['idle']);
    expect(() => parseJournal('{"seq":1}')).toThrow(/needs seq, at/);
  });

  it('--serve: the replayed frame is on /lens/state of the same handler, the lens key is required when set', async () => {
    const lens = new LensHub(new FakeClock('2026-01-05T14:00:00Z'));
    const server = await serveLens(lens, 0, 'k'.repeat(24));
    try {
      const port = (server.address() as { port: number }).port;
      await replay(selectSeq(sample(), '9'), lens, { sleep: async () => {} });
      expect((await fetch(`http://127.0.0.1:${port}/lens/state`)).status).toBe(401);
      const r = await fetch(`http://127.0.0.1:${port}/lens/state`, { headers: { 'x-lens-key': 'k'.repeat(24) } });
      const s = (await r.json()) as LensState;
      expect(s.frame).toEqual({ kind: 'quiet', urgent: { from: 'Sitter', line: 'School ends early at 2:15' } });
    } finally {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  });

  it('the CLI prints the check and every frame, exit 0', () => {
    const r = spawnSync(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', `${repo}/tools/replay-lens-journal.ts`, SAMPLE, '--step', '0'], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('journal frames 15, with a logged layout 15, identical to today\'s layoutFrame 15, differ 0');
    expect(r.stdout.split('\n').filter((l) => l.includes(' → lens seq '))).toHaveLength(15);
  });
});
