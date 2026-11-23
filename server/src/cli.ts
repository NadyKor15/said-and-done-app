// Shared plumbing for `npm run probe:<name> -- <args>`: token from the vault, a Bot API client,
// output that never contains the token, Ctrl-C and --listen timeouts.

import { parseArgs, type ParseArgsConfig } from 'node:util';
import { createBotApi, TelegramError, type BotApi } from './telegram.ts';
import { getBotToken } from './vault.ts';

export interface ProbeContext<V> {
  api: BotApi;
  values: V;
  print: (label: string, value?: unknown) => void;
  /** Aborts on Ctrl-C, or after --listen seconds when the probe calls listenSignal(). */
  signal: AbortSignal;
  listenSignal: (seconds: number) => AbortSignal;
}

export function parseProbeArgs<T extends NonNullable<ParseArgsConfig['options']>>(options: T, argv = process.argv.slice(2)) {
  return parseArgs({ options, args: argv, strict: true, allowPositionals: false }).values;
}

export function requireNumber(value: unknown, name: string): number {
  const n = Number(value);
  if (value === undefined || value === '' || !Number.isFinite(n)) throw new Error(`--${name} <number> is required`);
  return n;
}

/** `parse` runs first, so bad arguments fail before the vault is touched. */
export async function runProbe<V>(name: string, parse: () => V, body: (ctx: ProbeContext<V>) => Promise<void>): Promise<void> {
  let token = '';
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  try {
    const values = parse();
    token = await getBotToken();
    const api = createBotApi({ token });
    const print = (label: string, value?: unknown) => {
      const text = value === undefined ? label : `${label}: ${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}`;
      console.log(api.redact(text));
    };
    const listenSignal = (seconds: number) => AbortSignal.any([stop.signal, AbortSignal.timeout(seconds * 1000)]);
    await body({ api, values, print, signal: stop.signal, listenSignal });
  } catch (err) {
    const redact = (s: string) => (token ? s.split(token).join('<token>') : s);
    if (err instanceof TelegramError) console.error(redact(`probe ${name}: Bot API error in ${err.method}: ${err.errorCode} ${err.description}`));
    else console.error(redact(`probe ${name}: ${err instanceof Error ? err.message : String(err)}`));
    process.exitCode = 1;
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
