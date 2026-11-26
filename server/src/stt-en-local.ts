// English speech to text on this Mac: NVIDIA Parakeet TDT 0.6B v2 (English only) in the MLX build by
// mlx-community, run by the parakeet-mlx CLI that `stt-local` already uses for v3. Nothing leaves the Mac.
// The weights are pinned: repo + revision (commit sha) from the config, loaded from the local Hugging Face
// cache with HF_HUB_OFFLINE=1 (no download at run time; a missing snapshot is an error, and the caller
// falls back to Groq). One CLI process per phrase: the model is in memory only while it reads the file.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import type { RunStt } from './stt-groq.ts';

export const DEFAULT_PARAKEET_CLI = join(homedir(), 'llm-engines/parakeet-mlx/venv/bin/parakeet-mlx');
export const DEFAULT_HF_HOME = join(homedir(), 'llm-engines/hf-home');

export type ExecFileFn = (
  file: string,
  args: string[],
  opts: { env: NodeJS.ProcessEnv; timeout: number },
) => Promise<void>;

const execFileP: ExecFileFn = (file, args, opts) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { env: opts.env, timeout: opts.timeout, maxBuffer: 1 << 20 }, (err) => (err ? reject(err) : resolve()));
  });

export interface ParakeetLocalOptions {
  /** Hugging Face repo, e.g. "mlx-community/parakeet-tdt-0.6b-v2". */
  model: string;
  /** Commit sha of that repo (40 hex). */
  revision: string;
  hfHome?: string;
  command?: string;
  timeoutMs?: number;
  exec?: ExecFileFn;
}

/** Where the pinned snapshot lives in the local Hugging Face cache. */
export function snapshotDir(hfHome: string, model: string, revision: string): string {
  return join(hfHome, 'hub', `models--${model.split('/').join('--')}`, 'snapshots', revision);
}

export function createParakeetLocal(opts: ParakeetLocalOptions): RunStt {
  const hfHome = opts.hfHome ?? DEFAULT_HF_HOME;
  const command = opts.command ?? DEFAULT_PARAKEET_CLI;
  const exec = opts.exec ?? execFileP;
  const snap = snapshotDir(hfHome, opts.model, opts.revision);
  const short = `${opts.model}@${opts.revision.slice(0, 7)}`;
  return async (file: string) => {
    if (!existsSync(join(snap, 'model.safetensors')) || !existsSync(join(snap, 'config.json'))) {
      throw new Error(`parakeet: ${short} is not in the local cache`);
    }
    const out = await mkdtemp(join(tmpdir(), 'said-and-done-en-'));
    try {
      try {
        await exec(command, [file, '--model', snap, '--output-format', 'txt', '--output-dir', out], {
          env: { ...process.env, HF_HOME: hfHome, HF_HUB_OFFLINE: '1' },
          timeout: opts.timeoutMs ?? 60_000,
        });
      } catch (err) {
        const e = err as { killed?: boolean; signal?: string; code?: unknown };
        throw new Error(`parakeet: ${short} ${e.killed ? `timed out (${e.signal ?? 'killed'})` : `failed (exit ${String(e.code ?? '?')})`}`);
      }
      const txt = join(out, `${basename(file, extname(file))}.txt`);
      return existsSync(txt) ? (await readFile(txt, 'utf8')).trim() : '';
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  };
}
