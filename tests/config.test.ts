import { describe, expect, it } from 'vitest';
import { loadConfig, parseConfig } from '../server/src/config.ts';
import { Roster } from '../server/src/core/roster.ts';

describe('config file', () => {
  it('the example loads and builds a roster', () => {
    const cfg = loadConfig(new URL('../said-and-done.example.json', import.meta.url));
    expect(cfg.day.owner.name).toBe('Nadya');
    expect(cfg.day.widgets).toBe(false);
    expect(new Roster(cfg.people).circle('family').map((p) => p.name)).toEqual(['Mike', 'Grandma', 'Nanny']);
  });

  it('missing or wrong fields are named', () => {
    expect(() => parseConfig({})).toThrow(/owner/);
    const base = JSON.parse(JSON.stringify(loadConfig(new URL('../said-and-done.example.json', import.meta.url))));
    const raw = { owner: base.day.owner, timeZone: 'Mars/Olympus', teamChatId: null, daycare: base.day.daycare, people: [] };
    expect(() => parseConfig(raw)).toThrow(RangeError);
    expect(() => parseConfig({ ...raw, timeZone: 'America/New_York', people: [{ key: 'x', name: 'X', circle: 'friends' }] })).toThrow(/circle/);
    expect(parseConfig({ ...raw, timeZone: 'America/New_York' }).day.urgent.words).toEqual(['urgent', 'срочно']);
  });
});
