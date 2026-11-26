// Address forms without punctuation (speech to text drops commas): "Oleg call Jane", "Tell Anya print…",
// "Oleg called Jane" / "Oleg sent…" (sounds like the base form). Only for roster names, only before an
// errand verb, only at the start of the phrase or a sentence. Nothing else may change.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { errandBase, markAddresses, splitByRules } from '../server/src/core/planner.ts';
import { demoPeople } from '../server/src/demo/day.ts';

const people = demoPeople();
const team = people.map((p) => ({ key: p.key, name: p.name, aliases: [...(p.aliases ?? [])] }));
const keys = (t: string, addressRules = true) => splitByRules(t, team, { addressRules }).personal.map((p) => p.key).sort();

describe('planner: address forms without punctuation', () => {
  it.each([
    ['Oleg call Jane personally.', ['oleg'], 'Call Jane personally.'],
    ["I'm late. Oleg sent the invoice today.", ['oleg'], 'Send the invoice today.'],
    ['Tell Anya print the labels.', ['anya'], 'Print the labels.'],
    ['Oleg checked the stock. Anya answered the mails.', ['anya', 'oleg'], 'Check the stock.'],
    ['mike pick up ronan at four', ['mike'], 'Pick up ronan at four.'],
    ['Mike buy milk on the way home.', ['mike'], 'Buy milk on the way home.'],
  ])('%s → %j', (phrase, who, firstText) => {
    expect(keys(phrase, false)).not.toEqual(who); // the old rules missed it
    const plan = splitByRules(phrase, team);
    expect(plan.personal.map((p) => p.key).sort()).toEqual(who);
    expect(plan.personal[0]!.text).toBe(firstText);
  });

  it.each([
    'Oleg is waiting',
    'Oleg took the call',
    'Oleg wrote over 24 h ago',
    'Mike already took it',
    'Mike stops sharing → lost at once',
    'Grandma and Nanny see the same',
    'Olive oil is out, buy two bottles.',
    'Onions are cheap today, buy a bag.',
    'Make the slides bigger for the meeting.',
    'Any news from the bank? Check at noon.',
    'Grammar in the letter is wrong, fix it.',
    "Alexa, I'm running late",
    'Parcel in Miami, tomorrow by 2 pm',
    'Max 20 calls in 5 seconds',
    'Mic taps first',
    'Please ask Oleg to call Jane.', // not at a sentence start: unchanged
    'I think Oleg called Jane yesterday.', // a name inside a sentence: a story, not an errand
  ])('no new task: %s', (phrase) => {
    expect(markAddresses(phrase, team.flatMap((t) => [t.name, ...t.aliases]))).toBe(phrase);
    expect(keys(phrase)).toEqual(keys(phrase, false));
  });

  it('"Tell Anya, …" with the comma works as before', () => {
    expect(keys('Tell Anya, print the labels.', false)).toEqual(['anya']);
    expect(keys('Tell Anya, print the labels.')).toEqual(['anya']);
  });

  it('only forms that sound like the base count: called/checked/sent yes, took/wrote/gave no', () => {
    expect(['called', 'checked', 'answered', 'printed', 'sent', 'picked', 'stopped', 'call'].map(errandBase)).toEqual(['call', 'check', 'answer', 'print', 'send', 'pick', 'stop', 'call']);
    expect(['took', 'wrote', 'gave', 'is', 'already', 'and', 'waiting'].map(errandBase)).toEqual([null, null, null, null, null, null, null]);
  });

  it('every phrase in the tests and the demo: the new rules add or move no task', () => {
    const files = [
      ...readdirSync('tests').filter((f) => f.endsWith('.ts') && !['planner-address.test.ts', 'name-snap.test.ts', 'v2-heard.ts'].includes(f)).map((f) => join('tests', f)),
      ...readdirSync('server/src/demo').map((f) => join('server/src/demo', f)),
    ];
    const phrases = new Set<string>();
    for (const f of files) {
      for (const m of readFileSync(f, 'utf8').matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`([^`]*)`/g)) {
        const s = (m[1] ?? m[2] ?? m[3] ?? '').replace(/\\'/g, "'");
        if ((s.match(/[A-Za-z]{2,}/g) ?? []).length >= 3 && !s.includes('${')) phrases.add(s);
      }
    }
    const changed = [...phrases].filter((p) => JSON.stringify(keys(p)) !== JSON.stringify(keys(p, false)));
    console.log(`planner address rules on the corpus: ${phrases.size} phrases, ${changed.length} plans changed${changed.length ? `\n  ${changed.join('\n  ')}` : ''}`);
    expect(phrases.size).toBeGreaterThan(500);
    expect(changed).toEqual([]);
  });
});
