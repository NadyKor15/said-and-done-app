// Joins survive a restart (live test 23.11: after a restart Mike had to press Start again).

import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Roster, type PersonConfig, type RosterState } from '../server/src/core/roster.ts';
import { loadRosterState, saveRosterState } from '../server/src/state-file.ts';

const PEOPLE: PersonConfig[] = [
  { key: 'oleg', name: 'Oleg', circle: 'team' },
  { key: 'mike', name: 'Mike', circle: 'family', startCode: 'mike-t3' },
  { key: 'nanny', name: 'Nanny', circle: 'family', telegramId: 77 },
];

describe('roster state across restarts', () => {
  it('a join is reported once, and a new roster restored from it reaches the same people', () => {
    const states: RosterState[] = [];
    const a = new Roster(PEOPLE, { onChange: (s) => states.push(s) });
    a.join(a.byKey('mike')!, { id: 256 });
    a.join(a.byKey('mike')!, { id: 256 }); // pressing Start again changes nothing
    expect(states).toEqual([
      { mike: { telegramId: 256, started: false }, nanny: { telegramId: 77, started: false } },
      { mike: { telegramId: 256, started: true }, nanny: { telegramId: 77, started: false } },
    ]);
    const b = new Roster(PEOPLE);
    expect(b.chatOf(b.byKey('mike')!)).toBeNull();
    expect(b.restore(states.at(-1)!)).toEqual([]);
    expect(b.chatOf(b.byKey('mike')!)).toBe(256);
    expect(b.chatOf(b.byKey('nanny')!)).toBeNull();
  });

  it('a saved entry that clashes with the config or another person is skipped, unknown keys too', () => {
    const r = new Roster(PEOPLE);
    const skipped = r.restore({
      nanny: { telegramId: 99, started: true }, // config says 77
      mike: { telegramId: 77, started: true }, // 77 is the nanny
      ghost: { telegramId: 5, started: true },
      oleg: { telegramId: 12, started: true },
    });
    expect(skipped.sort()).toEqual(['ghost', 'mike', 'nanny']);
    expect(r.chatOf(r.byKey('oleg')!)).toBe(12);
    expect(r.byKey('nanny')!.telegramId).toBe(77);
    expect(r.chatOf(r.byKey('mike')!)).toBeNull();
  });

  it('the state file round-trips, is private to the user and a missing file means nobody joined', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-state-'));
    const path = join(dir, 'said-and-done.state.json');
    expect(loadRosterState(path)).toEqual({});
    saveRosterState(path, { mike: { telegramId: 256, started: true } });
    expect(loadRosterState(path)).toEqual({ mike: { telegramId: 256, started: true } });
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ roster: { mike: { telegramId: 256, started: true } } });
  });
});
