// Pure helpers for the lens (no SDK import, so the root test suite can run them in Node).
// G2 text containers: plain text, left/top aligned, one font; createStartUpPageContainer
// takes up to 1000 characters, textContainerUpgrade up to 2000 (Even Hub docs, Display).

export interface LensView {
  lines: string[];
  tap: string | null;
  at: string;
}

export const CREATE_LIMIT = 1000;
export const UPGRADE_LIMIT = 2000;
export const POLL_MS = 3000;
export const WAITING: LensView = { lines: ['Said & Done', 'Connecting…'], tap: null, at: '' };

export function parseLensView(value: unknown): LensView | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (!Array.isArray(v.lines) || !v.lines.every((l) => typeof l === 'string')) return null;
  const tap = typeof v.tap === 'string' ? v.tap : null;
  return { lines: v.lines as string[], tap, at: typeof v.at === 'string' ? v.at : '' };
}

export function toContent(view: LensView, limit = CREATE_LIMIT): string {
  const text = view.lines.join('\n');
  const chars = [...text];
  return chars.length <= limit ? text : `${chars.slice(0, limit - 1).join('')}…`;
}

/** Same text on screen → no upgrade call (avoids needless redraws over Bluetooth). */
export function changed(prev: LensView | null, next: LensView): boolean {
  return !prev || prev.lines.join('\n') !== next.lines.join('\n');
}
