// PROTOTYPE: name snapping after the local English recognizer (parakeet v2). Not wired into the bot.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { splitByRules } from '../server/src/core/planner.ts';
import { demoPeople } from '../server/src/demo/day.ts';
import { isOrdinary, loadSystemWords, snapNames, soundKey, type SnapName } from '../server/src/name-snap.ts';

const words = loadSystemWords();
const people = demoPeople();
const roster: SnapName[] = people.map((p) => ({ name: p.name, labels: p.aliases ?? [] }));
const team = people.map((p) => ({ key: p.key, name: p.name, aliases: p.aliases ?? [] }));
const tasks = (text: string) => splitByRules(text, team).personal.map((t) => t.key).sort();

// What parakeet-tdt-0.6b-v2 (mlx-community@8ae1553) heard in her recording of 2026-11-26.
const V2_HEARD = "Everyone, I'm at the clinic until 11. Alyaq called Jane personally Anya Meet the Courier.";

describe.skipIf(!words)('name snapping (prototype)', () => {
  it('her phrase through v2: no personal tasks before, Oleg and Anya after (as with Groq)', () => {
    expect(tasks(V2_HEARD)).toEqual([]);
    const r = snapNames(V2_HEARD, roster, words);
    expect(r.replaced).toEqual([['Alyaq', 'Oleg']]);
    expect(r.marked).toEqual(['Oleg', 'Anya']);
    expect(tasks(r.text)).toEqual(['anya', 'oleg']);
  });

  it('sound keys: Alyaq ~ Oleg; ordinary words are recognised with their endings', () => {
    expect(soundKey('Alyaq')).toBe(soundKey('Oleg'));
    expect(soundKey('Mikey')).toBe(soundKey('Mike'));
    for (const w of ['called', 'making', 'stopped', 'courier', "I'm", 'olive', 'any']) expect(isOrdinary(w, words!)).toBe(true);
    for (const w of ['Alyaq', 'Mikey']) expect(isOrdinary(w, words!)).toBe(false);
  });

  it('never replaces an ordinary word, a word outside an address position, or with two candidates', () => {
    expect(snapNames('Olive oil is out, buy two bottles.', roster, words).replaced).toEqual([]); // ordinary
    expect(snapNames('Any news from the bank? Check at noon.', roster, words).replaced).toEqual([]); // ordinary, sounds like Anya
    expect(snapNames('Please ask Alyaq later.', roster, words).replaced).toEqual([]); // not an address position
    // from the Even docs: an assistant, a city, a rate limit, a short word — no replacement, no task
    for (const p of ["Alexa, I'm running late", 'Parcel in Miami, tomorrow by 2 pm', 'Max 20 calls in 5 seconds', 'Mic taps first']) {
      const r = snapNames(p, roster, words);
      expect([p, r.replaced]).toEqual([p, []]);
      expect(tasks(r.text)).toEqual(tasks(p));
    }
    const twins: SnapName[] = [{ name: 'Mike', labels: [] }, { name: 'Max', labels: [] }, { name: 'Mika', labels: [] }];
    expect(snapNames('Mikka, call the bank.', twins, words).replaced).toEqual([]); // Mike and Mika: two candidates
  });

  it('without a word list nothing is snapped and no markers are added', () => {
    expect(snapNames(V2_HEARD, roster, null)).toEqual({ text: V2_HEARD, replaced: [], marked: [] });
  });

  it('false positives: every phrase in the tests and the demo — 0 words replaced, 0 tasks added or moved', () => {
    const files = [
      ...readdirSync('tests').filter((f) => f.endsWith('.ts') && f !== 'name-snap.test.ts').map((f) => join('tests', f)),
      ...readdirSync('server/src/demo').map((f) => join('server/src/demo', f)),
    ];
    const phrases = new Set<string>();
    for (const f of files) {
      for (const m of readFileSync(f, 'utf8').matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`([^`]*)`/g)) {
        const s = (m[1] ?? m[2] ?? m[3] ?? '').replace(/\\'/g, "'");
        if ((s.match(/[A-Za-z]{2,}/g) ?? []).length >= 3 && !s.includes('${')) phrases.add(s);
      }
    }
    let replaced = 0;
    let changedPlans = 0;
    const bad: string[] = [];
    for (const p of phrases) {
      const r = snapNames(p, roster, words);
      replaced += r.replaced.length;
      if (r.replaced.length) bad.push(`replaced ${JSON.stringify(r.replaced)} in: ${p}`);
      if (JSON.stringify(tasks(r.text)) !== JSON.stringify(tasks(p))) {
        changedPlans += 1;
        bad.push(`${p} → ${r.text}`);
      }
    }
    console.log(`name-snap corpus: ${phrases.size} phrases, ${replaced} words replaced, ${changedPlans} plans changed${bad.length ? `\n  ${bad.join('\n  ')}` : ''}`);
    expect(phrases.size).toBeGreaterThan(200);
    expect(bad).toEqual([]);
    expect(replaced).toBe(0);
  });
});
