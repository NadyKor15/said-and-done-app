// One current frame for the glasses. A moment that takes the lens (`show`) also receives the
// taps and swipes until another moment takes it; updates in place (`refresh`) never steal it.
// `interrupt` lays a passing frame over it (the mic is listening): no one gets taps meanwhile,
// and `resume` brings the moment's frame back, unless a moment took the lens in between.

import type { Clock } from './clock.ts';
import { layoutFrame, type LensFrame, type LensLayout } from './lens.ts';

export type LensAction = 'click' | 'up' | 'down';
export const LENS_ACTIONS: readonly LensAction[] = ['click', 'up', 'down'];

export interface LensOwner {
  readonly id: string;
  onLens(action: LensAction): Promise<void>;
}

export interface LensState {
  seq: number;
  at: string;
  /** What a tap does now, for the app's own hint (null = nothing). */
  tap: string | null;
  frame: LensFrame;
  layout: LensLayout;
}

export class LensHub {
  private readonly clock: Clock;
  private frame: LensFrame = { kind: 'idle' };
  private tapHint: string | null = null;
  private owner: LensOwner | null = null;
  private saved: { frame: LensFrame; owner: LensOwner | null; tap: string | null } | null = null;
  private seq = 0;
  private readonly listeners = new Set<(s: LensState) => void>();

  constructor(clock: Clock) {
    this.clock = clock;
  }

  state(): LensState {
    return { seq: this.seq, at: new Date(this.clock.now()).toISOString(), tap: this.tapHint, frame: this.frame, layout: layoutFrame(this.frame) };
  }

  get ownerId(): string | null {
    return this.owner?.id ?? null;
  }

  /** Takes the lens: this frame is shown and `owner` receives the input. */
  show(frame: LensFrame, owner: LensOwner | null, tap: string | null = null): void {
    this.saved = null;
    this.owner = owner;
    this.set(frame, tap);
  }

  /** Changes the frame only if `ownerId` holds the lens. Returns whether it did. */
  refresh(ownerId: string, frame: LensFrame, tap: string | null = null): boolean {
    if (this.saved) {
      // Under a passing frame: keep the update for `resume`.
      if (this.saved.owner?.id !== ownerId) return false;
      this.saved = { ...this.saved, frame, tap };
      return true;
    }
    if (this.owner?.id !== ownerId) return false;
    this.set(frame, tap);
    return true;
  }

  /** Gives the lens back to idle if `ownerId` holds it. */
  release(ownerId: string): void {
    if (this.saved) {
      if (this.saved.owner?.id === ownerId) this.saved = { frame: { kind: 'idle' }, owner: null, tap: null };
      return;
    }
    if (this.owner?.id === ownerId) this.show({ kind: 'idle' }, null);
  }

  /** Shows a passing frame over the current one (a second call only changes the frame). */
  interrupt(frame: LensFrame): void {
    if (!this.saved) this.saved = { frame: this.frame, owner: this.owner, tap: this.tapHint };
    this.owner = null;
    this.set(frame, null);
  }

  get interrupted(): boolean {
    return this.saved !== null;
  }

  /** Brings back what `interrupt` covered; nothing if a moment took the lens since. */
  resume(): void {
    const saved = this.saved;
    if (!saved) return;
    this.saved = null;
    this.owner = saved.owner;
    this.set(saved.frame, saved.tap);
  }

  async act(action: LensAction): Promise<LensState> {
    if (this.owner) await this.owner.onLens(action);
    return this.state();
  }

  subscribe(fn: (s: LensState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(frame: LensFrame, tap: string | null): void {
    this.frame = frame;
    this.tapHint = tap;
    this.seq += 1;
    const s = this.state();
    for (const fn of this.listeners) fn(s);
  }
}
