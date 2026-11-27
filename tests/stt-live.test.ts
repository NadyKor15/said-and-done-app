// Live speech to text on real recordings (opt-in, never in CI: needs the Mac with stt-local, a Groq key
// (SAID_DONE_GROQ_KEY or the vault, see server/src/vault.ts) and the network). The recordings are private and are NOT in this repo:
//   SD_STT_LIVE=1 SD_STT_LIVE_EN_WAV=<16 kHz mono wav> SD_STT_LIVE_EN_OGA=<same phrase, Telegram .oga> \
//   SD_STT_LIVE_RU=<a Russian voice note .oga> npx vitest run tests/stt-live.test.ts
// One Groq call per English file, stt-local for the Russian note and for the control.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { chooseStt, createGroqStt, type SttLanguage } from '../server/src/stt-groq.ts';
import { createParakeetLocal } from '../server/src/stt-en-local.ts';
import { createLocalStt, createPcmStt, runCommand } from '../server/src/stt-local.ts';
import type { BotApi } from '../server/src/telegram.ts';
import { getGroqKey } from '../server/src/vault.ts';

const live = process.env.SD_STT_LIVE === '1';
const EN_REF = "Everyone, I'm at the clinic until 11. Oleg, call Jane personally. Anya, meet the courier.";

const NUM: Record<string, string> = { '11': 'eleven', '10': 'ten', '12': 'twelve' };
export function words(t: string): string[] {
  return t
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => NUM[w] ?? w);
}

/** Word edit distance (substitutions + insertions + deletions). */
export function wordErrors(ref: string, hyp: string): number {
  const r = words(ref);
  const h = words(hyp);
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const cur = [i];
    for (let j = 1; j <= h.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (r[i - 1] === h[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[h.length]!;
}

const share = (t: string, re: RegExp) => {
  const letters = [...t].filter((c) => /\p{L}/u.test(c));
  return letters.length ? letters.filter((c) => re.test(c)).length / letters.length : 0;
};
const latin = (t: string) => share(t, /[A-Za-z]/);
const cyrillic = (t: string) => share(t, /[Ѐ-ӿ]/);

/** PCM samples of a 16 kHz mono s16le WAV (walks the chunks; the file has a LIST chunk before data). */
function wavPcm(file: string): Uint8Array {
  const b = readFileSync(file);
  expect(b.toString('ascii', 0, 4)).toBe('RIFF');
  let at = 12;
  let fmtOk = false;
  while (at + 8 <= b.length) {
    const id = b.toString('ascii', at, at + 4);
    const size = b.readUInt32LE(at + 4);
    if (id === 'fmt ') fmtOk = b.readUInt16LE(at + 8) === 1 && b.readUInt16LE(at + 10) === 1 && b.readUInt32LE(at + 12) === 16_000 && b.readUInt16LE(at + 22) === 16;
    if (id === 'data') {
      expect(fmtOk).toBe(true);
      return b.subarray(at + 8, at + 8 + size);
    }
    at += 8 + size + (size % 2);
  }
  throw new Error('no data chunk');
}

function telegramFrom(file: string) {
  const api: BotApi = { call: async <T,>() => ({ file_path: 'voice/file_0.oga' }) as T, redact: (t: string) => t };
  const fetchImpl = (async () => new Response(new Uint8Array(readFileSync(file)))) as unknown as typeof fetch;
  return { api, token: '1:live-test', fetchImpl };
}

function voice(lang: SttLanguage, localV2 = false) {
  const counts = { cloud: 0 };
  const lines: string[] = [];
  const choice = chooseStt(lang, {
    local: runCommand('stt-local', 300_000),
    groq: (onSend) => createGroqStt({ getKey: getGroqKey, language: 'en', onSend }),
    localEn: localV2 ? createParakeetLocal({ model: 'mlx-community/parakeet-tdt-0.6b-v2', revision: '8ae155301e23d820d82aa60d24817c900e69e487' }) : undefined,
    log: (l) => lines.push(l),
    onCloud: () => counts.cloud++,
  });
  return { choice, counts, lines };
}

describe.skipIf(!live)('live speech to text on her recordings', () => {
  it.skipIf(process.env.SD_STT_LIVE_V2 !== '1')('English from the glasses mic → parakeet v2 on this Mac → Latin, WER ≤ 2; +0 cloud', async () => {
    const v = voice('en', true);
    const text = await createPcmStt({ run: v.choice.run }).fromPcm(wavPcm(process.env.SD_STT_LIVE_EN_WAV!));
    console.log(`LIVE en/glasses v2 local: ${text} | errors ${wordErrors(EN_REF, text)}/${words(EN_REF).length} | ${v.lines.join('; ')}`);
    expect(v.lines).toEqual(['stt: parakeet-v2(en) local']);
    expect(latin(text)).toBeGreaterThan(0.95);
    expect(wordErrors(EN_REF, text)).toBeLessThanOrEqual(2);
    expect(v.counts.cloud).toBe(0);
  }, 120_000);

  it('English from the glasses mic (PCM) → Groq en → Latin, WER ≤ 2; +1 cloud', async () => {
    const v = voice('en');
    const text = await createPcmStt({ run: v.choice.run }).fromPcm(wavPcm(process.env.SD_STT_LIVE_EN_WAV!));
    console.log(`LIVE en/glasses: ${text} | errors ${wordErrors(EN_REF, text)}/${words(EN_REF).length}`);
    expect(latin(text)).toBeGreaterThan(0.95);
    expect(wordErrors(EN_REF, text)).toBeLessThanOrEqual(2);
    expect(v.counts.cloud).toBe(1);
    expect(v.lines).toEqual(['stt: groq(en) cloud']);
  }, 120_000);

  it('English Telegram voice note (.oga) → Groq en → Latin, WER ≤ 2; +1 cloud', async () => {
    const v = voice('en');
    const text = await createLocalStt({ ...telegramFrom(process.env.SD_STT_LIVE_EN_OGA!), run: v.choice.run }).transcribe('f');
    console.log(`LIVE en/telegram: ${text} | errors ${wordErrors(EN_REF, text)}/${words(EN_REF).length}`);
    expect(latin(text)).toBeGreaterThan(0.95);
    expect(wordErrors(EN_REF, text)).toBeLessThanOrEqual(2);
    expect(v.counts.cloud).toBe(1);
  }, 120_000);

  it('Russian voice note with ru → stt-local as before → Cyrillic; +0 cloud', async () => {
    const v = voice('ru');
    const text = await createLocalStt({ ...telegramFrom(process.env.SD_STT_LIVE_RU!), run: v.choice.run }).transcribe('f');
    console.log(`LIVE ru/telegram: ${text}`);
    expect(cyrillic(text)).toBeGreaterThan(0.9);
    expect(words(text).length).toBeGreaterThan(10);
    expect(v.counts.cloud).toBe(0);
    expect(v.lines).toEqual([]);
  }, 300_000);

  it('control (must differ): the same English PCM through the old path (auto = stt-local) → Cyrillic, fails WER', async () => {
    const v = voice('auto');
    const text = await createPcmStt({ run: v.choice.run }).fromPcm(wavPcm(process.env.SD_STT_LIVE_EN_WAV!));
    console.log(`LIVE control en via stt-local: ${text} | errors ${wordErrors(EN_REF, text)}/${words(EN_REF).length}`);
    expect(cyrillic(text)).toBeGreaterThan(0.5);
    expect(wordErrors(EN_REF, text)).toBeGreaterThan(2);
    expect(v.counts.cloud).toBe(0);
  }, 300_000);
});

describe('word error count used above', () => {
  it('counts "until 11" = "until eleven" and the bad Cyrillic reading as many errors', () => {
    expect(wordErrors(EN_REF, "Everyone, I'm at the clinic until eleven. Oleg, call Jane personally. Anya, meet the courier.")).toBe(0);
    expect(wordErrors(EN_REF, 'Everyone I am at the clinic until 11 Oleg call Jane personally Anya meet the courier')).toBe(2);
    expect(wordErrors(EN_REF, 'Эвериван, ам эт зе клиник антиэн. Олег кол Джейн персонали, Аня медвери.')).toBeGreaterThan(10);
    expect(words(EN_REF)).toHaveLength(15);
  });
});
