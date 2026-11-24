// Long polling (getUpdates). One poller per bot: a second one gets 409 Conflict.

import { TelegramError, type BotApi, type TgUpdate } from './telegram.ts';

export type UpdateType =
  | 'message'
  | 'edited_message'
  | 'callback_query'
  | 'widget_query'
  | 'business_connection'
  | 'business_message'
  | 'edited_business_message'
  | 'deleted_business_messages';

export interface PollOptions {
  /** Persisted by Telegram for the bot: the next getUpdates without it keeps this list. */
  allowedUpdates: UpdateType[];
  onUpdate: (update: TgUpdate) => Promise<void> | void;
  timeoutSec?: number;
  signal?: AbortSignal;
  /** Drop updates that were queued before the start (default true). */
  skipPending?: boolean;
  /** Stop after the first empty batch (used by tests and one-shot runs). */
  untilIdle?: boolean;
  onError?: (err: unknown, update: TgUpdate) => void;
  /** A getUpdates failure the loop rides out (429, 5xx, network); default prints one line. */
  onPollError?: (err: unknown, waitMs: number) => void;
  /** Waits between retries; tests pass a fake. */
  sleep?: (ms: number) => Promise<void>;
}

const MAX_BACKOFF_MS = 30_000;

/**
 * How long to wait before polling again after a getUpdates failure, or null if it is fatal.
 * Live 23.11 20:13 ET: one "429 Too Many Requests: retry after 5" stopped the whole bot.
 * 409 (a second poller) and 401/403/404 (token) stay fatal; everything else is waited out.
 */
export function pollRetryMs(err: unknown, attempt: number): number | null {
  if (err instanceof TelegramError) {
    if (err.errorCode === 429) {
      const after = Number((err.parameters as { retry_after?: number } | undefined)?.retry_after);
      const fromText = Number(/retry after (\d+)/i.exec(err.description)?.[1]);
      const sec = Number.isFinite(after) && after > 0 ? after : Number.isFinite(fromText) && fromText > 0 ? fromText : 5;
      return sec * 1000;
    }
    if (err.errorCode === 409 || err.errorCode === 401 || err.errorCode === 403 || err.errorCode === 404) return null;
  }
  return Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempt, 5));
}

export async function skipPendingUpdates(api: BotApi): Promise<number> {
  // offset -1 returns only the newest update and forgets every older one.
  const last = await api.call<TgUpdate[]>('getUpdates', { offset: -1, limit: 1, timeout: 0 });
  return last.length ? last[last.length - 1]!.update_id + 1 : 0;
}

export async function poll(api: BotApi, opts: PollOptions): Promise<{ handled: number }> {
  const timeout = opts.timeoutSec ?? 25;
  let offset = opts.skipPending === false ? 0 : await skipPendingUpdates(api);
  let handled = 0;
  let failures = 0;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  while (!opts.signal?.aborted) {
    let batch: TgUpdate[];
    try {
      batch = await api.call<TgUpdate[]>(
        'getUpdates',
        { offset: offset || undefined, timeout, allowed_updates: opts.allowedUpdates },
        { timeoutMs: (timeout + 10) * 1000, signal: opts.signal },
      );
      failures = 0;
    } catch (err) {
      if (opts.signal?.aborted) break;
      const wait = pollRetryMs(err, failures);
      if (wait === null) throw err;
      failures += 1;
      (opts.onPollError ?? defaultOnPollError)(err, wait);
      await sleep(wait);
      continue;
    }
    for (const update of batch) {
      offset = update.update_id + 1;
      try {
        await opts.onUpdate(update);
      } catch (err) {
        (opts.onError ?? defaultOnError)(err, update);
      }
      handled += 1;
    }
    if (batch.length === 0 && opts.untilIdle) break;
  }
  return { handled };
}

function defaultOnPollError(err: unknown, waitMs: number): void {
  console.error(`getUpdates failed, retrying in ${Math.round(waitMs / 1000)} s: ${err instanceof Error ? err.message : String(err)}`);
}

function defaultOnError(err: unknown, update: TgUpdate): void {
  console.error(`handler error on update ${update.update_id}: ${err instanceof Error ? err.message : String(err)}`);
}
