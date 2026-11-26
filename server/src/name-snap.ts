// Off by default (config sttEnglish.nameSnap). After the local English recognizer
// (parakeet v2) a name of someone in the roster can come out as a near-sounding non-word
// ("Oleg" → "Alyaq") and the address punctuation can be lost ("… personally Anya Meet the courier").
// The planner then finds nobody. This pass:
//   1. snaps a capitalized NON-dictionary word in an address position to the one roster name with the
//      same sound key (no candidate or two candidates → untouched);
//   2. a roster name inside a sentence before a Capitalized errand verb starts a new sentence
//      ("… personally Anya Meet …" → "… personally. Anya, Meet …"); sentence starts are read by the planner.
// Ordinary words (in the system word list) are never replaced. Without a word list nothing is snapped.

import { existsSync, readFileSync } from 'node:fs';
import { ERRAND_VERBS, errandBase } from './core/planner.ts';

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
    (startOf(i) && i + 1 < toks.length && /^\s+$/.test(toks[i]!.after) && errandBase(toks[i + 1]!.w) !== null);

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

  // 2. a roster name inside a sentence, without punctuation, before a Capitalized errand verb
  //    ("… personally Anya Meet the courier") starts a new sentence: "… personally. Anya, Meet …".
  //    At a sentence start the planner reads "Oleg call…" / "Oleg called…" itself (markAddresses).
  for (let i = 1; i < toks.length - 1; i++) {
    const t = toks[i]!;
    const p = isLabel(t.w);
    const next = toks[i + 1]!;
    if (!p || !words || startOf(i) || !/^\s+$/.test(t.after) || !/^\s+$/.test(toks[i - 1]!.after)) continue;
    if (!/^[A-Z]/.test(next.w) || !ERRAND_VERBS.has(next.w.toLowerCase()) || isLabel(next.w)) continue;
    toks[i - 1]!.after = '. ';
    t.after = ', ';
    marked.push(p.name);
  }
  const out = lead + toks.map((t) => t.w + t.after).join('');
  return { text: out, replaced, marked };
}
