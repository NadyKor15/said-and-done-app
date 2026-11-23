// What the G2 lens shows: a few short lines of plain text (576 x 288, one firmware font,
// left/top aligned). The server builds the lines; the glasses app only draws them.
// Line budget: our lens mock (docs/ui/.../lens-A.html) fits 30 characters per line at 18 px pitch.

export const LENS_MAX_CHARS = 30;
export const LENS_MAX_LINES = 7;

/** "━━━━━━━━━━────" — the route bar from the lens mock, 14 cells by default. */
export function progressBar(fraction: number, cells = 14): string {
  const f = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  const done = Math.round(f * cells);
  return '━'.repeat(done) + '─'.repeat(cells - done);
}

/** Cuts a line to the lens width with an ellipsis (code points, not UTF-16 units). */
export function fitLine(line: string, max = LENS_MAX_CHARS): string {
  const chars = [...line];
  return chars.length <= max ? line : `${chars.slice(0, max - 1).join('')}…`;
}

export interface LensView {
  lines: string[];
  /** What a tap on the temple does now (null = nothing). */
  tap: string | null;
  at: string;
}

export function lensView(lines: string[], tap: string | null, now = new Date()): LensView {
  return { lines: lines.slice(0, LENS_MAX_LINES).map((l) => fitLine(l)), tap, at: now.toISOString() };
}

/** Moment 16:20 of the day: someone is on the way. */
export function approachLines(who: string, place: string, etaMin: number | null, progress: number): string[] {
  if (etaMin === 0) return [`${who} is at ${place} ✓`];
  return [`${who} to ${place}${etaMin != null ? ` · ${etaMin} min` : ''}`, progressBar(progress)];
}
