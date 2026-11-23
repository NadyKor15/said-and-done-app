// Long polling (getUpdates). One poller per bot: a second one gets 409 Conflict.

import type { BotApi, TgUpdate } from './telegram.ts';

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
  while (!opts.signal?.aborted) {
    let batch: TgUpdate[];
    try {
      batch = await api.call<TgUpdate[]>(
        'getUpdates',
        { offset: offset || undefined, timeout, allowed_updates: opts.allowedUpdates },
        { timeoutMs: (timeout + 10) * 1000, signal: opts.signal },
      );
    } catch (err) {
      if (opts.signal?.aborted) break;
      throw err;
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

function defaultOnError(err: unknown, update: TgUpdate): void {
  console.error(`handler error on update ${update.update_id}: ${err instanceof Error ? err.message : String(err)}`);
}
