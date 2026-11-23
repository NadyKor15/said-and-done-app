// Voice notes on the bot's machine: download through getFile, recognize locally, clean up, never leak the token.

import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createLocalStt } from '../server/src/stt-local.ts';
import { redactToken, type BotApi } from '../server/src/telegram.ts';

const TOKEN = '123456:SECRET-part-of-the-token';

function fakeApi(filePath: string | undefined): BotApi & { calls: Array<[string, unknown]> } {
  const calls: Array<[string, unknown]> = [];
  return {
    calls,
    async call<T>(method: string, params?: Record<string, unknown>) {
      calls.push([method, params]);
      return { file_id: 'f1', file_path: filePath } as T;
    },
    redact: (t: string) => redactToken(t, TOKEN),
  };
}

describe('local speech to text for voice notes', () => {
  it('downloads the file, runs the recognizer on it, returns trimmed text and removes the file', async () => {
    const api = fakeApi('voice/file_7.oga');
    const urls: string[] = [];
    let seenPath = '';
    const stt = createLocalStt({
      api,
      token: TOKEN,
      fetchImpl: (async (url: string) => {
        urls.push(url);
        return new Response(new Uint8Array([1, 2, 3]));
      }) as unknown as typeof fetch,
      run: async (file) => {
        seenPath = file;
        expect(readFileSync(file)).toEqual(Buffer.from([1, 2, 3]));
        return '  Всем: я в поликлинике до 11.\n';
      },
    });
    await expect(stt.transcribe('f1')).resolves.toBe('Всем: я в поликлинике до 11.');
    expect(api.calls).toEqual([['getFile', { file_id: 'f1' }]]);
    expect(urls).toEqual([`https://api.telegram.org/file/bot${TOKEN}/voice/file_7.oga`]);
    expect(seenPath.endsWith('.oga')).toBe(true);
    expect(existsSync(seenPath)).toBe(false);
  });

  it('a failed download does not print the token and still cleans up', async () => {
    let ran = false;
    const stt = createLocalStt({
      api: fakeApi('voice/x.oga'),
      token: TOKEN,
      fetchImpl: (async (url: string) => {
        throw new Error(`connect failed for ${url}`);
      }) as unknown as typeof fetch,
      run: async () => {
        ran = true;
        return 'x';
      },
    });
    const err = await stt.transcribe('f1').catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain('SECRET');
    expect((err as Error).message).toContain('<token>');
    expect(ran).toBe(false);
  });

  it('empty recognition and missing file path are errors, not empty tasks', async () => {
    const ok = (async () => new Response(new Uint8Array([1]))) as unknown as typeof fetch;
    await expect(createLocalStt({ api: fakeApi('v.oga'), token: TOKEN, fetchImpl: ok, run: async () => '   ' }).transcribe('f1')).rejects.toThrow('nothing recognized');
    await expect(createLocalStt({ api: fakeApi(undefined), token: TOKEN, fetchImpl: ok, run: async () => 'x' }).transcribe('f1')).rejects.toThrow('no file path');
    const bad = (async () => new Response('nope', { status: 404 })) as unknown as typeof fetch;
    await expect(createLocalStt({ api: fakeApi('v.oga'), token: TOKEN, fetchImpl: bad, run: async () => 'x' }).transcribe('f1')).rejects.toThrow('HTTP 404');
  });
});
