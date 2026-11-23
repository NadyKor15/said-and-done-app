// Small text helpers shared by the planner and the lens (code points, not UTF-16 units).

/** Lens line budget: the approved lens mock fits 30 characters per line. */
export const LENS_MAX_CHARS = 30;

export function charLength(text: string): number {
  return [...text].length;
}

/** Cuts to `max` characters with an ellipsis. */
export function fitLine(line: string, max = LENS_MAX_CHARS): string {
  const chars = [...line];
  return chars.length <= max ? line : `${chars.slice(0, max - 1).join('')}…`;
}

/**
 * Shortens for the lens: whole text if it fits, else up to the first clause break
 * (", ; — –") that fits, else up to the last space, with an ellipsis.
 */
export function shorten(text: string, max = LENS_MAX_CHARS): string {
  const t = text.trim();
  if (charLength(t) <= max) return t;
  const clause = /\s*[,;—–]\s*/g;
  let best = '';
  for (const m of t.matchAll(clause)) {
    const head = t.slice(0, m.index).trim();
    if (charLength(head) <= max && charLength(head) >= 12) best = head;
    else if (charLength(head) > max) break;
  }
  if (best) return best;
  const chars = [...t].slice(0, max - 1).join('');
  const space = chars.lastIndexOf(' ');
  return `${(space >= 8 ? chars.slice(0, space) : chars).replace(/[\s,;:—–-]+$/, '')}…`;
}

export function capitalize(text: string): string {
  const [first = '', ...rest] = [...text];
  return first.toLocaleUpperCase() + rest.join('');
}

/** "Mike and Nanny", "Grandma, Mike and Nanny". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `word` as a whole word in `text`, any case, any script. */
export function hasWord(text: string, word: string): boolean {
  if (!word.trim()) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(word.trim())}($|[^\\p{L}\\p{N}])`, 'iu').test(text);
}
