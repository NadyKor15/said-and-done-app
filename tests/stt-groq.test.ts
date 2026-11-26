// English voice goes to Groq (cloud, counted and logged), Russian and "auto" stay on the old on-device path.
// Groq is faked here; tests/stt-live.test.ts runs the real thing on her recordings (opt-in).

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../server/src/config.ts';
import { LensAudio } from '../server/src/lens-audio.ts';
import { chooseStt, createGroqStt, GROQ_MODEL } from '../server/src/stt-groq.ts';
import { createLocalStt, createPcmStt, PCM_BYTES_PER_SECOND } from '../server/src/stt-local.ts';
import { redactToken, type BotApi } from '../server/src/telegram.ts';

const KEY = 'gsk_TEST_secret_key_value_0123456789';
const EN = "Everyone, I'm at the clinic until 11. Oleg, call Jane personally. Anya, meet the courier.";

interface Seen {
  url: string;
  auth: string | null;
  fields: Record<string, string>;
  fileName: string;
  fileType: string;
  fileBytes: number;
}

function fakeGroq(reply: { status?: number; text?: string; throws?: string } = {}) {
  const seen: Seen[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const form = init.body as FormData;
    const fields: Record<string, string> = {};
    let fileName = '';
    let fileType = '';
    let fileBytes = 0;
    for (const [k, v] of form.entries()) {
      if (typeof v === 'string') fields[k] = v;
      else {
        fileName = (v as File).name;
        fileType = (v as File).type;
        fileBytes = (v as File).size;
      }
    }
    seen.push({ url, auth: new Headers(init.headers).get('authorization'), fields, fileName, fileType, fileBytes });
    if (reply.throws) throw new Error(reply.throws);
    return new Response(JSON.stringify({ text: reply.text ?? ` ${EN} ` }), { status: reply.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, seen };
}

function audioFile(name: string, bytes = 100): string {
  const dir = mkdtempSync(join(tmpdir(), 'sd-stt-test-'));
  const f = join(dir, name);
  writeFileSync(f, new Uint8Array(bytes));
  return f;
}

describe('Groq speech to text (English)', () => {
  it('sends whisper-large-v3 with language=en and the key as a bearer, returns trimmed text', async () => {
    const g = fakeGroq();
    let keys = 0;
    let sent = 0;
    const run = createGroqStt({ getKey: async () => (keys++, KEY), language: 'en', fetchImpl: g.fetchImpl, onSend: () => sent++ });
    await expect(run(audioFile('lens.wav', 320))).resolves.toBe(EN);
    await run(audioFile('voice.oga', 50));
    expect(g.seen[0]).toMatchObject({
      url: 'https://api.groq.com/openai/v1/audio/transcriptions',
      auth: `Bearer ${KEY}`,
      fields: { model: GROQ_MODEL, language: 'en', response_format: 'json', temperature: '0' },
      fileName: 'lens.wav',
      fileType: 'audio/wav',
      fileBytes: 320,
    });
    // Telegram voice (.oga) goes as .ogg — Groq checks the extension
    expect(g.seen[1]).toMatchObject({ fileName: 'voice.ogg', fileType: 'audio/ogg', fileBytes: 50 });
    expect(keys).toBe(1); // key read once, kept in memory
    expect(sent).toBe(2);
  });

  it('errors never carry the key; no key → nothing is sent and nothing is counted', async () => {
    const down = fakeGroq({ throws: `socket hang up, auth Bearer ${KEY}` });
    const err = await createGroqStt({ getKey: async () => KEY, language: 'en', fetchImpl: down.fetchImpl })(audioFile('a.wav')).catch((e: Error) => e.message);
    expect(err).toContain('groq: request failed');
    expect(err).not.toContain(KEY);
    expect(err).toContain('<groq-key>');

    const bad = fakeGroq({ status: 500 });
    await expect(createGroqStt({ getKey: async () => KEY, language: 'en', fetchImpl: bad.fetchImpl })(audioFile('a.wav'))).rejects.toThrow(/^groq: HTTP 500$/);

    const none = fakeGroq();
    let sent = 0;
    const noKey = createGroqStt({ getKey: async () => { throw new Error('vault read failed: HTTP 403'); }, language: 'en', fetchImpl: none.fetchImpl, onSend: () => sent++ });
    await expect(noKey(audioFile('a.wav'))).rejects.toThrow('groq: key not available (vault read failed: HTTP 403)');
    expect(none.seen).toHaveLength(0);
    expect(sent).toBe(0);
  });

  it('a 401 drops the cached key so the next phrase reads it again', async () => {
    let n = 0;
    let keys = 0;
    const fetchImpl = (async () => (n++ === 0 ? new Response('{}', { status: 401 }) : new Response(JSON.stringify({ text: 'ok' })))) as unknown as typeof fetch;
    const run = createGroqStt({ getKey: async () => (keys++, KEY), language: 'en', fetchImpl });
    await expect(run(audioFile('a.wav'))).rejects.toThrow('HTTP 401');
    await expect(run(audioFile('a.wav'))).resolves.toBe('ok');
    expect(keys).toBe(2);
  });
});

describe('chooseStt: language from the config', () => {
  const setup = (language: 'auto' | 'en' | 'ru') => {
    const g = fakeGroq();
    const lines: string[] = [];
    const calls = { local: 0, cloud: 0 };
    const choice = chooseStt(language, {
      local: async () => (calls.local++, 'Всем: я в поликлинике до 11.'),
      groq: (onSend) => createGroqStt({ getKey: async () => KEY, language: 'en', fetchImpl: g.fetchImpl, onSend }),
      log: (l) => lines.push(l),
      onCloud: () => calls.cloud++,
    });
    return { choice, g, lines, calls };
  };

  it('en → Groq: +1 cloud per phrase and a log line without the words', async () => {
    const { choice, g, lines, calls } = setup('en');
    expect(choice).toMatchObject({ label: 'groq(en) cloud', cloud: true });
    await expect(choice.run(audioFile('a.wav'))).resolves.toBe(EN);
    expect(calls).toEqual({ local: 0, cloud: 1 });
    expect(g.seen).toHaveLength(1);
    expect(lines).toEqual(['stt: groq(en) cloud']);
    expect(lines.join(' ')).not.toContain('clinic');
  });

  it.each(['ru', 'auto'] as const)('%s → the old on-device path: +0 cloud, Groq never called', async (lang) => {
    const { choice, g, lines, calls } = setup(lang);
    expect(choice).toMatchObject({ label: 'stt-local', cloud: false });
    await expect(choice.run(audioFile('a.oga'))).resolves.toBe('Всем: я в поликлинике до 11.');
    expect(calls).toEqual({ local: 1, cloud: 0 });
    expect(g.seen).toHaveLength(0);
    expect(lines).toEqual([]);
  });

  it('Telegram voice note and glasses mic both follow the choice', async () => {
    const { choice, g, calls } = setup('en');
    const api: BotApi = { call: async <T,>() => ({ file_path: 'voice/file_1.oga' }) as T, redact: (t: string) => redactToken(t, '1:tok') };
    const tg = createLocalStt({ api, token: '1:tok', fetchImpl: (async () => new Response(new Uint8Array(40))) as unknown as typeof fetch, run: choice.run });
    await expect(tg.transcribe('f1')).resolves.toBe(EN);
    const pcm = createPcmStt({ run: choice.run });
    await expect(pcm.fromPcm(new Uint8Array(PCM_BYTES_PER_SECOND))).resolves.toBe(EN);
    expect(calls.cloud).toBe(2);
    expect(g.seen.map((s) => s.fileName)).toEqual(['voice.ogg', 'lens.wav']);
  });

  it('glasses: a phrase through /lens/audio with en reaches say() in Latin letters and logs the cloud line', async () => {
    const { choice, lines } = setup('en');
    const said: string[] = [];
    const lensLines: string[] = [];
    const lens = { interrupt: () => {}, resume: () => {}, interrupted: false } as never;
    const audio = new LensAudio({
      lens,
      clock: { now: () => 0 } as never,
      stt: createPcmStt({ run: choice.run }),
      say: async (t) => (said.push(t), 'assign'),
      log: (l) => lensLines.push(l),
      later: () => {},
    });
    const r = await audio.chunk({ session: 's1', seq: 0, end: true, via: 'hold', pcm: new Uint8Array(PCM_BYTES_PER_SECOND) });
    expect(r.status).toBe(200);
    expect(said).toEqual([EN]);
    expect(lines).toEqual(['stt: groq(en) cloud']);
    expect(lensLines.join(' ')).not.toContain('clinic');
  });
});

describe('config: sttLanguage', () => {
  const base = JSON.parse(readFileSync(new URL('../said-and-done.example.json', import.meta.url), 'utf8'));
  it('defaults to auto (old behaviour) and accepts en / ru', () => {
    const { sttLanguage: _drop, ...noLang } = base;
    expect(parseConfig(noLang).sttLanguage).toBe('auto');
    expect(parseConfig({ ...base, sttLanguage: 'en' }).sttLanguage).toBe('en');
    expect(parseConfig({ ...base, sttLanguage: 'ru' }).sttLanguage).toBe('ru');
  });
  it('anything else is a config error', () => {
    expect(() => parseConfig({ ...base, sttLanguage: 'english' })).toThrow('sttLanguage must be one of auto, en, ru');
  });
});
