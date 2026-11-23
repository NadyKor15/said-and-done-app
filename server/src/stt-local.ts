// Speech to text for her voice notes on the machine that runs the bot: the Telegram file is
// downloaded to a private temp folder, read by a local command (default `stt-local`, an on-device
// recognizer), and deleted. Errors never carry the bot token.

import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SpeechToText } from './core/day.ts';
import { DEFAULT_API_BASE, type BotApi } from './telegram.ts';

export interface LocalSttOptions {
  api: BotApi;
  token: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** Turns an audio file into text; default runs `stt-local <file>`. */
  run?: (file: string) => Promise<string>;
  timeoutMs?: number;
}

export function runCommand(command: string, timeoutMs: number) {
  return (file: string) =>
    new Promise<string>((resolve, reject) => {
      execFile(command, [file], { timeout: timeoutMs, maxBuffer: 1 << 20 }, (err, stdout) => {
        if (err) reject(new Error(`${command} failed: ${err.message}`));
        else resolve(stdout);
      });
    });
}

export function createLocalStt(opts: LocalSttOptions): SpeechToText {
  const base = (opts.baseUrl ?? DEFAULT_API_BASE).replace(/\/+$/, '');
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const run = opts.run ?? runCommand('stt-local', timeoutMs);
  return {
    async transcribe(fileId: string): Promise<string> {
      const file = await opts.api.call<{ file_path?: string }>('getFile', { file_id: fileId });
      if (!file.file_path) throw new Error('voice note: Telegram gave no file path');
      const dir = await mkdtemp(join(tmpdir(), 'said-and-done-voice-'));
      try {
        let res: Response;
        try {
          res = await doFetch(`${base}/file/bot${opts.token}/${file.file_path}`, { signal: AbortSignal.timeout(timeoutMs) });
        } catch (err) {
          throw new Error(opts.api.redact(`voice note download failed: ${err instanceof Error ? err.message : String(err)}`));
        }
        if (!res.ok) throw new Error(`voice note download failed: HTTP ${res.status}`);
        const ext = file.file_path.includes('.') ? file.file_path.slice(file.file_path.lastIndexOf('.')) : '.oga';
        const audio = join(dir, `voice${ext}`);
        await writeFile(audio, new Uint8Array(await res.arrayBuffer()), { mode: 0o600 });
        const text = (await run(audio)).trim();
        if (!text) throw new Error('voice note: nothing recognized');
        return text;
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
