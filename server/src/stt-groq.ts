// Which recognizer reads her voice, by the language set in the config (`sttLanguage`).
//   "auto" (default) and "ru": the on-device `stt-local` command, as before.
//   "en": Groq whisper-large-v3 with language=en — a CLOUD call. The on-device model picks the language
//        itself and turns English with a Russian accent into Cyrillic ("Эвериван, ам эт зе клиник…"),
//        so English goes to Groq. Every call is counted (`onCloud`) and logged as `stt: groq(en) cloud`;
//        this path is never described as on-device.
// The Groq key comes from the vault (vault.ts getGroqKey), is kept in memory only and never printed:
// every error message is passed through `redact` before it leaves this file.

import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { snapNames } from './name-snap.ts';

export const STT_LANGUAGES = ['auto', 'en', 'ru'] as const;
export type SttLanguage = (typeof STT_LANGUAGES)[number];

/** Turns an audio file into text. */
export type RunStt = (file: string) => Promise<string>;

export const GROQ_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
export const GROQ_MODEL = 'whisper-large-v3';

/** Groq checks the file name: .oga (Telegram voice) is Ogg/Opus, sent as .ogg. */
const NAME_FOR: Record<string, string> = { '.oga': '.ogg', '.opus': '.ogg' };
const MIME: Record<string, string> = { '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.webm': 'audio/webm', '.flac': 'audio/flac' };

export interface GroqSttOptions {
  /** Reads the key (vault). Called once; a 401 drops it so the next call reads it again. */
  getKey: () => Promise<string>;
  language: 'en';
  fetchImpl?: typeof fetch;
  url?: string;
  model?: string;
  timeoutMs?: number;
  /** Called right before the audio leaves the machine (after the key is known). */
  onSend?: () => void;
}

export function createGroqStt(opts: GroqSttOptions): RunStt {
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 60_000;
  let key: string | null = null;
  const redact = (text: string) => (key ? text.split(key).join('<groq-key>') : text);
  return async (file: string) => {
    try {
      key ??= await opts.getKey();
    } catch (err) {
      throw new Error(`groq: key not available (${err instanceof Error ? err.message : 'error'})`);
    }
    const audio = await readFile(file);
    const ext = extname(file).toLowerCase();
    const sendExt = NAME_FOR[ext] ?? ext;
    const form = new FormData();
    form.append('model', opts.model ?? GROQ_MODEL);
    form.append('language', opts.language);
    form.append('response_format', 'json');
    form.append('temperature', '0');
    form.append('file', new Blob([new Uint8Array(audio)], { type: MIME[sendExt] ?? 'application/octet-stream' }), basename(file, ext) + sendExt);
    opts.onSend?.();
    let res: Response;
    try {
      res = await doFetch(opts.url ?? GROQ_URL, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}` },
        body: form,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new Error(redact(`groq: request failed (${err instanceof Error ? err.message : String(err)})`));
    }
    if (res.status === 401) key = null;
    if (!res.ok) throw new Error(`groq: HTTP ${res.status}`);
    const body = (await res.json().catch(() => ({}))) as { text?: unknown };
    return typeof body.text === 'string' ? body.text.trim() : '';
  };
}

export interface SttChoice {
  run: RunStt;
  /** For the startup log: "stt-local" or "groq(en) cloud". */
  label: string;
  cloud: boolean;
}

/**
 * The recognizer for a language. `local` is the old path (stt-local, parakeet v3); `groq` is built only
 * for "en" and gets `onSend`, which it calls right before the audio leaves the machine: that moment logs
 * `stt: groq(en) cloud` (never the words) and calls `onCloud` once (for "Sent to cloud AI today").
 * With `localEn` (parakeet v2, English only, on this Mac), "en" tries it first and logs
 * `stt: parakeet-v2(en) local` (+0 cloud); Groq runs only if it fails, times out or hears nothing.
 */
export function chooseStt(
  language: SttLanguage,
  deps: {
    local: RunStt;
    groq: (onSend: () => void) => RunStt;
    localEn?: RunStt;
    log?: (line: string) => void;
    onCloud?: () => void;
  },
): SttChoice {
  if (language !== 'en') return { run: deps.local, label: 'stt-local', cloud: false };
  const groq = deps.groq(() => {
    deps.log?.('stt: groq(en) cloud');
    deps.onCloud?.();
  });
  const localEn = deps.localEn;
  if (!localEn) return { run: groq, label: 'groq(en) cloud', cloud: true };
  return {
    label: 'parakeet-v2(en) local, groq(en) cloud if it fails',
    cloud: true,
    run: async (file) => {
      let why: string;
      try {
        const text = (await localEn(file)).trim();
        if (text) {
          deps.log?.('stt: parakeet-v2(en) local');
          return text;
        }
        why = 'nothing recognized';
      } catch (err) {
        why = err instanceof Error ? err.message.split('\n')[0]! : 'error';
      }
      deps.log?.(`stt: parakeet-v2(en) local: ${why} → groq`);
      return groq(file);
    },
  };
}

/**
 * Name snapping on the local recognizer's text (config sttEnglish.nameSnap; `people` null = off, the
 * recognizer is returned as is). Logs how many names were snapped, never the words.
 */
export function withNameSnap(
  run: RunStt,
  people: Array<{ name: string; aliases?: string[] }> | null,
  log?: (line: string) => void,
): RunStt {
  if (!people) return run;
  const roster = people.map((p) => ({ name: p.name, labels: p.aliases ?? [] }));
  return async (file) => {
    const r = snapNames(await run(file), roster);
    if (r.replaced.length || r.marked.length) log?.(`stt: name snap ${r.replaced.length} replaced, ${r.marked.length} marked`);
    return r.text;
  };
}
