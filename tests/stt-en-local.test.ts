// English on this Mac (parakeet v2, pinned snapshot, offline), Groq only when it fails.

import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../server/src/config.ts';
import { createParakeetLocal, snapshotDir, type ExecFileFn } from '../server/src/stt-en-local.ts';
import { chooseStt, withNameSnap } from '../server/src/stt-groq.ts';
import { V2_HEARD, V2_SNAPPED } from './v2-heard.ts';
import { createPcmStt, PCM_BYTES_PER_SECOND } from '../server/src/stt-local.ts';
import { readFileSync } from 'node:fs';

const MODEL = 'mlx-community/parakeet-tdt-0.6b-v2';
const REV = '8ae155301e23d820d82aa60d24817c900e69e487';
const EN = "Everyone, I'm at the clinic until 11. Oleg, call Jane personally. Anya, meet the courier.";

function cache(withWeights = true): string {
  const home = mkdtempSync(join(tmpdir(), 'sd-hf-'));
  const snap = snapshotDir(home, MODEL, REV);
  mkdirSync(snap, { recursive: true });
  writeFileSync(join(snap, 'config.json'), '{}');
  if (withWeights) writeFileSync(join(snap, 'model.safetensors'), 'x');
  return home;
}

/** A fake parakeet-mlx: writes <stem>.txt into --output-dir. */
function fakeCli(text: string | null, fail?: { killed?: boolean; code?: number }) {
  const calls: Array<{ file: string; args: string[]; env: NodeJS.ProcessEnv; timeout: number }> = [];
  const exec: ExecFileFn = async (file, args, opts) => {
    calls.push({ file, args, env: opts.env, timeout: opts.timeout });
    if (fail) throw Object.assign(new Error('boom'), { killed: fail.killed ?? false, signal: fail.killed ? 'SIGTERM' : null, code: fail.code ?? null });
    const out = args[args.indexOf('--output-dir') + 1]!;
    const stem = args[0]!.split('/').pop()!.replace(/\.[^.]+$/, '');
    if (text !== null) writeFileSync(join(out, `${stem}.txt`), `${text}\n`);
  };
  return { exec, calls };
}

describe('parakeet v2 on this Mac', () => {
  it('runs the CLI on the pinned snapshot, offline, and returns the text', async () => {
    const home = cache();
    const cli = fakeCli(EN);
    const run = createParakeetLocal({ model: MODEL, revision: REV, hfHome: home, command: '/bin/parakeet-mlx', exec: cli.exec, timeoutMs: 1234 });
    await expect(run('/x/lens.wav')).resolves.toBe(EN);
    const c = cli.calls[0]!;
    expect(c.file).toBe('/bin/parakeet-mlx');
    expect(c.args.slice(0, 3)).toEqual(['/x/lens.wav', '--model', snapshotDir(home, MODEL, REV)]);
    expect(c.args).toContain('txt');
    expect(c.env).toMatchObject({ HF_HUB_OFFLINE: '1', HF_HOME: home });
    expect(c.timeout).toBe(1234);
    expect(snapshotDir(home, MODEL, REV)).toBe(join(home, 'hub', 'models--mlx-community--parakeet-tdt-0.6b-v2', 'snapshots', REV));
  });

  it('a snapshot not in the cache is an error, and the CLI is not started', async () => {
    const cli = fakeCli(EN);
    const run = createParakeetLocal({ model: MODEL, revision: REV, hfHome: cache(false), exec: cli.exec });
    await expect(run('/x/a.wav')).rejects.toThrow('parakeet: mlx-community/parakeet-tdt-0.6b-v2@8ae1553 is not in the local cache');
    expect(cli.calls).toHaveLength(0);
  });

  it('timeout and exit codes become short errors; no output file = empty text', async () => {
    const home = cache();
    await expect(createParakeetLocal({ model: MODEL, revision: REV, hfHome: home, exec: fakeCli(null, { killed: true }).exec })('/x/a.wav')).rejects.toThrow('timed out (SIGTERM)');
    await expect(createParakeetLocal({ model: MODEL, revision: REV, hfHome: home, exec: fakeCli(null, { code: 1 }).exec })('/x/a.wav')).rejects.toThrow('failed (exit 1)');
    await expect(createParakeetLocal({ model: MODEL, revision: REV, hfHome: home, exec: fakeCli(null).exec })('/x/a.wav')).resolves.toBe('');
  });
});

describe('chooseStt en: local v2 first, Groq only on failure', () => {
  const setup = (localEn: () => Promise<string>, lang: 'en' | 'ru' = 'en') => {
    const lines: string[] = [];
    const calls = { v3: 0, v2: 0, groq: 0, cloud: 0 };
    const choice = chooseStt(lang, {
      local: async () => (calls.v3++, 'Всем: я в поликлинике до 11.'),
      localEn: async () => (calls.v2++, localEn()),
      groq: (onSend) => async () => (onSend(), calls.groq++, EN),
      log: (l) => lines.push(l),
      onCloud: () => calls.cloud++,
    });
    return { choice, lines, calls };
  };

  it('v2 hears it → Latin text, +0 cloud, Groq untouched, log line without the words', async () => {
    const { choice, lines, calls } = setup(async () => ` ${EN} `);
    expect(choice.label).toBe('parakeet-v2(en) local, groq(en) cloud if it fails');
    await expect(choice.run('/x/a.wav')).resolves.toBe(EN);
    expect(calls).toEqual({ v3: 0, v2: 1, groq: 0, cloud: 0 });
    expect(lines).toEqual(['stt: parakeet-v2(en) local']);
  });

  it.each([
    ['fails', async () => { throw new Error('parakeet: mlx-community/parakeet-tdt-0.6b-v2@8ae1553 failed (exit 1)'); }, 'failed (exit 1)'],
    ['times out', async () => { throw new Error('parakeet: x timed out (SIGTERM)'); }, 'timed out'],
    ['hears nothing', async () => '  ', 'nothing recognized'],
  ])('v2 %s → Groq, +1 cloud, both lines logged', async (_n, local, why) => {
    const { choice, lines, calls } = setup(local);
    await expect(choice.run('/x/a.wav')).resolves.toBe(EN);
    expect(calls).toMatchObject({ v2: 1, groq: 1, cloud: 1, v3: 0 });
    expect(lines[0]).toContain(why);
    expect(lines[0]).toMatch(/→ groq$/);
    expect(lines[1]).toBe('stt: groq(en) cloud');
  });

  it('ru → old path (v3), +0 cloud, v2 and Groq untouched', async () => {
    const { choice, calls } = setup(async () => EN, 'ru');
    await expect(choice.run('/x/a.oga')).resolves.toBe('Всем: я в поликлинике до 11.');
    expect(calls).toEqual({ v3: 1, v2: 0, groq: 0, cloud: 0 });
  });

  it('the glasses path uses it too (PCM → WAV → v2)', async () => {
    const { choice, calls } = setup(async () => EN);
    await expect(createPcmStt({ run: choice.run }).fromPcm(new Uint8Array(PCM_BYTES_PER_SECOND))).resolves.toBe(EN);
    expect(calls).toMatchObject({ v2: 1, cloud: 0 });
  });
});

describe('config: sttEnglish', () => {
  const base = JSON.parse(readFileSync(new URL('../said-and-done.example.json', import.meta.url), 'utf8'));
  it('defaults to groq; local-then-groq needs a repo and a full commit sha', () => {
    const { sttEnglish: _d, ...noEn } = base;
    expect(parseConfig(noEn).sttEnglish).toEqual({ engine: 'groq', localModel: null, localRevision: null, nameSnap: false });
    expect(parseConfig({ ...base, sttEnglish: { engine: 'local-then-groq', localModel: MODEL, localRevision: REV } }).sttEnglish).toEqual({ engine: 'local-then-groq', localModel: MODEL, localRevision: REV, nameSnap: false });
    expect(parseConfig({ ...base, sttEnglish: { engine: 'local-then-groq', localModel: MODEL, localRevision: REV, nameSnap: true } }).sttEnglish.nameSnap).toBe(true);
    expect(() => parseConfig({ ...base, sttEnglish: { nameSnap: 'yes' } })).toThrow('nameSnap must be true or false');
    expect(() => parseConfig({ ...base, sttEnglish: { engine: 'local-then-groq', localModel: MODEL } })).toThrow('needs localModel and localRevision');
    expect(() => parseConfig({ ...base, sttEnglish: { engine: 'local-then-groq', localModel: MODEL, localRevision: 'main' } })).toThrow('full commit sha');
    expect(() => parseConfig({ ...base, sttEnglish: { engine: 'whisper' } })).toThrow('groq or local-then-groq');
  });
});

describe('withNameSnap (sttEnglish.nameSnap)', () => {
  const heard = V2_HEARD;
  const people = [{ name: 'Oleg', aliases: ['Олег'] }, { name: 'Anya', aliases: ['Аня'] }];
  it('off (null): the text is returned untouched and nothing is logged', async () => {
    const lines: string[] = [];
    const run = async () => heard;
    expect(withNameSnap(run, null, (l) => lines.push(l))).toBe(run);
    expect(await withNameSnap(run, null)('/x')).toBe(heard);
    expect(lines).toEqual([]);
  });
  it.skipIf(!existsSync('/usr/share/dict/words'))('on: misheard name snapped, a count in the log, never the words', async () => {
    const lines: string[] = [];
    const out = await withNameSnap(async () => heard, people, (l) => lines.push(l))('/x');
    expect(out).toBe(V2_SNAPPED);
    expect(lines).toEqual(['stt: name snap 1 replaced, 1 marked']);
  });
});
