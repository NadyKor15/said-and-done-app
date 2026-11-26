// PROTOTYPE (branch sdstt-names, not wired into the bot): after the local English recognizer
// (parakeet v2) a name of someone in the roster can come out as a near-sounding non-word
// ("Oleg" → "Alyaq") and the address punctuation can be lost ("… personally Anya Meet the courier").
// The planner then finds nobody. This pass:
//   1. snaps a capitalized NON-dictionary word in an address position to the one roster name with the
//      same sound key (no candidate or two candidates → untouched);
//   2. restores the address marker for a roster name: at a sentence start without "," / ":" → "Name, …";
//      in the middle of a sentence and followed by a Capitalized word → new sentence "… . Name, …".
// Ordinary words (in the system word list) are never replaced. Without a word list nothing is snapped.

import { existsSync, readFileSync } from 'node:fs';

export interface SnapName {
  /** What to write: the roster name. */
  name: string;
  /** Labels that already count as this person (name + Latin aliases). */
  labels: string[];
}

export interface SnapResult {
  text: string;
  /** Words replaced by a roster name: [heard, name]. */
  replaced: Array<[string, string]>;
  /** Address markers added for these names. */
  marked: string[];
}

const CLASS: Record<string, string> = {
  b: '1', p: '1', f: '1', v: '1',
  c: '2', g: '2', j: '2', k: '2', q: '2', s: '2', x: '2', z: '2',
  d: '3', t: '3',
  l: '4',
  m: '5', n: '5',
  r: '6',
};

/** A sound key: first letter's class ("V" for a vowel or y), then consonant classes without repeats. */
export function soundKey(word: string): string {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return '';
  let key = /[aeiouy]/.test(w[0]!) ? 'V' : (CLASS[w[0]!] ?? 'V');
  let last = CLASS[w[0]!] ?? '';
  for (const ch of w.slice(1)) {
    const c = CLASS[ch] ?? '';
    if (c && c !== last) key += c;
    if (!'hw'.includes(ch)) last = c;
  }
  return key;
}

/** Wake words and assistants she may say at the start ("Alexa, …"): never a roster person. */
const NOT_A_PERSON = new Set(['alexa', 'siri', 'google', 'cortana', 'bixby', 'gemini', 'claude', 'chatgpt', 'copilot', 'telegram']);

let knownNames: Set<string> | null | undefined;
/** Proper names the system knows (capitalized entries of words + propernames), lower-cased. */
export function loadKnownNames(dir = '/usr/share/dict'): Set<string> {
  if (knownNames) return knownNames;
  const out = new Set(NOT_A_PERSON);
  for (const f of ['words', 'propernames']) {
    const path = `${dir}/${f}`;
    if (!existsSync(path)) continue;
    for (const w of readFileSync(path, 'utf8').split('\n')) if (/^[A-Z]/.test(w)) out.add(w.toLowerCase());
  }
  knownNames = out;
  return out;
}

let systemWords: Set<string> | null | undefined;
/** Lower-case entries of /usr/share/dict/words (ordinary words; capitalized entries are names). */
export function loadSystemWords(path = '/usr/share/dict/words'): Set<string> | null {
  if (systemWords !== undefined) return systemWords;
  systemWords = existsSync(path) ? new Set(readFileSync(path, 'utf8').split('\n').filter((w) => w && w === w.toLowerCase())) : null;
  return systemWords;
}

const SENTENCE_END = /[.!?;]\s*$/;

/**
 * Verbs she uses to give an errand. A name gets an address marker only before one of these, in the base
 * form ("Oleg call Jane" → "Oleg, call Jane"); "Oleg is waiting", "Mike took it" stay as they are.
 */
export const ERRAND_VERBS = new Set(
  ('call meet send check buy pick bring take get book print answer reply pay order ship cancel move tell ask text ' +
    'email stay feed fix sign prepare confirm remind collect drop drive go come wait finish update post write find ' +
    'make put give help clean cook schedule review approve deliver return start stop phone ring grab handle sort ' +
    'arrange invite let keep watch look follow open close load').split(' '),
);

/** "called" → "call", "picks" → "pick": the base form if it is an errand verb, else null. */
function errandStem(word: string): string | null {
  const w = word.toLowerCase();
  if (ERRAND_VERBS.has(w)) return w;
  for (const [end, add] of [['ed', ''], ['ed', 'e'], ['d', ''], ['s', ''], ['es', ''], ['ing', ''], ['ing', 'e']] as const) {
    if (w.length > end.length + 1 && w.endsWith(end) && ERRAND_VERBS.has(w.slice(0, -end.length) + add)) return w.slice(0, -end.length) + add;
  }
  return null;
}

/** An ordinary English word: in the list as is, or after taking off a common ending (called, making, stops, I'm). */
export function isOrdinary(word: string, words: Set<string>): boolean {
  const w = word.toLowerCase().replace(/'(s|m|re|ve|ll|d|t)$/, '');
  if (words.has(w) || w === 'i') return true;
  const stems: string[] = [];
  for (const [end, add] of [['ies', 'y'], ['ied', 'y'], ['es', ''], ['s', ''], ['ed', ''], ['ed', 'e'], ['d', ''], ['ing', ''], ['ing', 'e'], ['ly', ''], ['er', ''], ['est', '']] as const) {
    if (w.length > end.length + 2 && w.endsWith(end)) {
      const stem = w.slice(0, -end.length) + add;
      stems.push(stem);
      if (/([b-df-hj-np-tv-z])\1$/.test(stem)) stems.push(stem.slice(0, -1)); // stopped → stop
    }
  }
  return stems.some((x) => words.has(x));
}

export function snapNames(text: string, roster: SnapName[], words: Set<string> | null = loadSystemWords(), names: Set<string> = loadKnownNames()): SnapResult {
  const replaced: Array<[string, string]> = [];
  const marked: string[] = [];
  const latin = roster
    .map((p) => ({ name: p.name, labels: [p.name, ...p.labels].filter((l) => /^[A-Za-z][A-Za-z' -]*$/.test(l)).map((l) => l.toLowerCase()) }))
    .filter((p) => p.labels.length);
  const isLabel = (w: string) => latin.find((p) => p.labels.includes(w.toLowerCase()));
  // tokens: words with what follows them (spaces and punctuation)
  const toks = [...text.matchAll(/([A-Za-z][A-Za-z']*)([^A-Za-z]*)/g)].map((m) => ({ w: m[1]!, after: m[2]!, at: m.index! }));
  const lead = toks.length ? text.slice(0, toks[0]!.at) : text;
  const startOf = (i: number) => i === 0 || SENTENCE_END.test(toks[i - 1]!.after);
  const ordinary = (w: string) => (words ? isOrdinary(w, words) : true);
  // "X, …" / "X: …" / "Tell X" / a sentence start followed by an errand verb ("Alyaq called Jane")
  const strongAddress = (i: number) =>
    /^\s*[,:]/.test(toks[i]!.after) ||
    (i > 0 && toks[i - 1]!.w.toLowerCase() === 'tell') ||
    (startOf(i) && i + 1 < toks.length && /^\s+$/.test(toks[i]!.after) && errandStem(toks[i + 1]!.w) !== null);

  // 1. snap
  if (words) {
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i]!;
      // a real name of someone else (Miami, Max, Alexa) is left alone; so is a weak position
      if (!/^[A-Z][a-z']+$/.test(t.w) || isLabel(t.w) || ordinary(t.w) || names.has(t.w.toLowerCase()) || !strongAddress(i)) continue;
      const key = soundKey(t.w);
      const hits = latin.filter((p) => p.labels.some((l) => soundKey(l) === key && Math.abs(l.length - t.w.length) <= 2));
      if (hits.length !== 1) continue;
      replaced.push([t.w, hits[0]!.name]);
      t.w = hits[0]!.name;
    }
  }

  // 2. address markers for roster names, only before an errand verb. The base form is needed, except
  //    right after a name snapped in step 1: that stretch was misheard, so "called" counts as "call".
  const snapped = new Set<number>();
  for (let i = 0, k = 0; i < toks.length && k < replaced.length; i++) if (toks[i]!.w === replaced[k]![1] && replaced[k]) (snapped.add(i), k++);
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    const p = isLabel(t.w);
    if (!p || /^\s*[,:]/.test(t.after) || i === toks.length - 1 || SENTENCE_END.test(t.after) || !/^\s+$/.test(t.after)) continue;
    const next = toks[i + 1]!;
    const verb = ERRAND_VERBS.has(next.w.toLowerCase()) || (snapped.has(i) && errandStem(next.w) !== null);
    if (!verb || !words) continue;
    if (startOf(i)) {
      t.after = ', ';
      marked.push(p.name);
    } else if (/^[A-Z]/.test(next.w) && /^\s+$/.test(toks[i - 1]!.after)) {
      toks[i - 1]!.after = '. ';
      t.after = ', ';
      marked.push(p.name);
    }
  }
  const out = lead + toks.map((t) => t.w + t.after).join('');
  return { text: out, replaced, marked };
}
