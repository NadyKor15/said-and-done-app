// What the G2 lens shows. A frame is the meaning ("team: 8 of 10"); a layout is where each
// container goes on the 576 x 288 canvas. Texts and positions follow the approved mock
// docs/ui/2026-11-23-image-first-day/html/lens-A.html (six frames). Frames marked "ours"
// are not in the mock: idle, confirm, notice and listening (with its mic icon).
//
// G2 rules kept here (Even Hub docs, Display): text is left/top aligned in one font, no fill,
// a border is the only decoration, at most 4 image and 8 text containers, image containers
// 20-288 x 20-144 px, exactly one container captures input.

import { fitLine, joinNames, LENS_MAX_CHARS } from './text.ts';

export const LENS_WIDTH = 576;
export const LENS_HEIGHT = 288;
export const MAX_TEXT_BOXES = 8;
export const MAX_IMAGE_BOXES = 4;
export const BAR_CELLS = 14;

export type IconName = 'team' | 'chat' | 'bell' | 'boy' | 'car' | 'mic';

/** Sizes of the pixel icons drawn by the glasses app (glasses/src/icons.ts). */
export const ICON_SIZE: Record<IconName, { w: number; h: number }> = {
  team: { w: 84, h: 54 },
  chat: { w: 62, h: 56 },
  bell: { w: 58, h: 58 },
  boy: { w: 52, h: 66 },
  car: { w: 78, h: 54 },
  mic: { w: 52, h: 58 },
};

export type LensFrame =
  | { kind: 'idle' }
  /** ours: her phrase was split, a tap sends it */
  | { kind: 'confirm'; title: string; lines: string[] }
  /** ours: her voice from the glasses mic is being recorded ('rec') or recognized ('heard') */
  | { kind: 'listening'; phase: 'rec' | 'heard'; seconds: number; hint: string | null }
  /** ours: a short result or a problem */
  | { kind: 'notice'; icon: IconName | null; title: string; lines: string[] }
  /** 9:30 */
  | { kind: 'team'; acked: number; expected: number; lines: string[]; tap: string | null }
  /** 13:10 */
  | { kind: 'decision'; from: string; summary: string; options: string[]; selected: number }
  /** 15:00 */
  | { kind: 'quiet'; urgent: { from: string; line: string } | null }
  /** 15:05 */
  | { kind: 'pickup'; kid: string; at: string; taker: string | null }
  /** 16:20 */
  | { kind: 'approach'; who: string; place: string; etaMin: number | null; progress: number; lost: boolean }
  /** 16:26 */
  | { kind: 'arrived'; who: string; kid: string; etaMin: number | null; others: string[] };

export type ImageRef =
  | { kind: 'icon'; icon: IconName }
  /** 9:30 progress: `filled` lit blocks out of `total`, the rest as low bars */
  | { kind: 'blocks'; filled: number; total: number }
  /** a reply option drawn in the mock's pixel font: a framed label, or (selected) a lit box with the label knocked out */
  | { kind: 'option'; label: string; selected: boolean };

export interface TextBox {
  id: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  /** Dim text (brightness 2 of 0-4); the mock uses green level 8 of 15. */
  dim?: boolean;
  /** Border width in px (option boxes). */
  border?: number;
  padding?: number;
  capture?: boolean;
}

export interface ImageBox {
  id: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  image: ImageRef;
}

export interface LensLayout {
  texts: TextBox[];
  images: ImageBox[];
}

// ------------------------------------------------------------------ texts

export function progressBar(fraction: number, cells = BAR_CELLS): string {
  const f = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  const done = Math.round(f * cells);
  return '━'.repeat(done) + '─'.repeat(cells - done);
}

export function teamHeader(acked: number, expected: number): string {
  return `Team: ${acked} of ${expected} got it`;
}

export function approachLine(who: string, place: string, etaMin: number | null): string {
  return etaMin == null ? `${who} to ${place}` : `${who} to ${place} · ${etaMin} min`;
}

export function arrivedLines(who: string, kid: string, etaMin: number | null, others: string[]): string[] {
  const lines = [`${kid} is with ${who} ✓`, `${'━'.repeat(BAR_CELLS)} ${etaMin != null ? `${etaMin} min → ` : ''}arrived`];
  if (others.length) lines.push(`${joinNames(others)} ${others.length === 1 ? 'sees' : 'see'} the same`);
  return lines;
}

export function listeningTitle(phase: 'rec' | 'heard'): string {
  return phase === 'rec' ? 'Listening…' : 'Heard ✓';
}

export function listeningLines(frame: { phase: 'rec' | 'heard'; seconds: number; hint: string | null }): string[] {
  // Plain characters only: which symbols the G2 font draws is checked one by one (display.ts).
  const secs = `${frame.phase === 'rec' ? 'recording' : 'heard'} · ${Math.max(0, Math.floor(frame.seconds))} s`;
  if (frame.phase === 'heard') return [secs, 'sorting it out…'];
  return frame.hint ? [secs, frame.hint] : [secs];
}

export function pickupQuestion(kid: string, at: string): string {
  return `Who picks up ${kid} at ${at}?`;
}

export function pickupAnswer(kid: string, taker: string | null): string {
  return taker ? `${taker} is picking up ${kid} ✓` : 'no one yet';
}

// ------------------------------------------------------------------ layout

const HEADER: Record<IconName, { x: number; y: number }> = {
  team: { x: 133, y: 35 },
  chat: { x: 115, y: 31 },
  bell: { x: 117, y: 31 },
  boy: { x: 110, y: 31 },
  car: { x: 129, y: 30 },
  mic: { x: 110, y: 31 },
};
const ICON_AT: Record<IconName, { x: number; y: number }> = {
  team: { x: 26, y: 22 },
  chat: { x: 26, y: 22 },
  bell: { x: 28, y: 18 },
  boy: { x: 28, y: 14 },
  car: { x: 24, y: 20 },
  mic: { x: 28, y: 16 },
};
const LINE_H = 40;
const BODY_Y = [101, 145, 189, 233];
const OPTION = { y: 164, w: 110, h: 54, xs: [26, 156, 286] };
const BAR = { x: 26, y: 102, w: 285, h: 26 };

class LayoutBuilder {
  readonly texts: TextBox[] = [];
  readonly images: ImageBox[] = [];
  private nextId = 1;

  text(name: string, x: number, y: number, text: string, extra: Partial<TextBox> = {}): this {
    const { w = LENS_WIDTH - x - 4, h = LINE_H, ...style } = extra;
    this.texts.push({ id: this.nextId++, name, x, y, w, h, text: fitLine(text, LENS_MAX_CHARS), ...style });
    return this;
  }

  image(name: string, x: number, y: number, w: number, h: number, image: ImageRef): this {
    this.images.push({ id: this.nextId++, name, x, y, w, h, image });
    return this;
  }

  icon(icon: IconName): this {
    const at = ICON_AT[icon];
    const size = ICON_SIZE[icon];
    return this.image(`icon-${icon}`, at.x, at.y, size.w, size.h, { kind: 'icon', icon });
  }

  header(icon: IconName, text: string, dim = false): this {
    this.icon(icon);
    const at = HEADER[icon];
    return this.text('header', at.x, at.y, text, dim ? { dim } : {});
  }

  body(lines: string[], ys = BODY_Y, x = 26): this {
    lines.slice(0, ys.length).forEach((line, i) => this.text(`line${i + 1}`, x, ys[i]!, line));
    return this;
  }

  build(): LensLayout {
    if (!this.texts.length) this.text('blank', 26, 35, ' ');
    // Exactly one container captures taps and swipes: the first text container.
    this.texts.forEach((t, i) => (t.capture = i === 0));
    return { texts: this.texts, images: this.images };
  }
}

export function layoutFrame(frame: LensFrame): LensLayout {
  const b = new LayoutBuilder();
  switch (frame.kind) {
    case 'idle':
      b.body(['Said & Done', 'Say one phrase.', 'Everyone gets their part.'], [35, 79, 123]);
      break;
    case 'confirm':
      b.header('team', frame.title).body(frame.lines);
      break;
    case 'listening':
      b.header('mic', listeningTitle(frame.phase)).body(listeningLines(frame));
      break;
    case 'notice':
      if (frame.icon) b.header(frame.icon, frame.title).body(frame.lines);
      else b.body([frame.title, ...frame.lines], [35, 79, 123, 167, 211]);
      break;
    case 'team': {
      const filled = frame.expected > 0 ? Math.round((Math.min(frame.acked, frame.expected) / frame.expected) * 10) : 0;
      b.header('team', teamHeader(frame.acked, frame.expected))
        .image('bar', BAR.x, BAR.y, BAR.w, BAR.h, { kind: 'blocks', filled, total: 10 })
        .text('count', 355, 95, `${frame.acked}/${frame.expected}`);
      const lines = frame.tap ? [...frame.lines.slice(0, 2), frame.tap] : frame.lines.slice(0, 3);
      b.body(lines, BODY_Y.slice(1));
      break;
    }
    case 'decision': {
      b.header('chat', `${frame.from} is waiting`).text('summary', 26, 99, frame.summary);
      // Options are pictures: the G2 font cannot be centred in a box (text is left/top only,
      // proportional) and has no fill for the selected one. Icon + 3 options = the 4-image limit.
      frame.options.slice(0, 3).forEach((label, i) => {
        b.image(`option${i + 1}`, OPTION.xs[i]!, OPTION.y, OPTION.w, OPTION.h, { kind: 'option', label, selected: i === frame.selected });
      });
      break;
    }
    case 'quiet':
      b.header('bell', 'quiet mode', true);
      if (frame.urgent) b.body([`${frame.urgent.from}: URGENT`, frame.urgent.line], [101, 142], 27);
      break;
    case 'pickup':
      b.header('boy', pickupQuestion(frame.kid, frame.at), true).body([pickupAnswer(frame.kid, frame.taker)], [98], 24);
      break;
    case 'approach': {
      b.header('car', approachLine(frame.who, frame.place, frame.etaMin)).body([progressBar(frame.progress)], [95], 25);
      if (frame.lost) b.text('lost', 25, 145, 'location lost', { dim: true });
      break;
    }
    case 'arrived': {
      const [head, bar, same] = arrivedLines(frame.who, frame.kid, frame.etaMin, frame.others);
      b.header('car', head!).body(same ? [bar!, same] : [bar!], [95, 145], 25);
      break;
    }
  }
  return b.build();
}

/** Problems with a layout against the G2 limits; empty = fine. */
export function checkLayout(layout: LensLayout): string[] {
  const issues: string[] = [];
  if (layout.texts.length > MAX_TEXT_BOXES) issues.push(`${layout.texts.length} text containers > ${MAX_TEXT_BOXES}`);
  if (layout.images.length > MAX_IMAGE_BOXES) issues.push(`${layout.images.length} image containers > ${MAX_IMAGE_BOXES}`);
  if (layout.texts.filter((t) => t.capture).length !== 1) issues.push('not exactly one capture container');
  const ids = [...layout.texts, ...layout.images].map((c) => c.id);
  if (new Set(ids).size !== ids.length) issues.push('duplicate container ids');
  for (const c of [...layout.texts, ...layout.images]) {
    if (c.x < 0 || c.y < 0 || c.x + c.w > LENS_WIDTH || c.y + c.h > LENS_HEIGHT) issues.push(`${c.name} outside 576 x 288`);
  }
  for (const i of layout.images) {
    if (i.w < 20 || i.w > 288 || i.h < 20 || i.h > 144) issues.push(`${i.name} image ${i.w} x ${i.h} outside 20-288 x 20-144`);
  }
  for (const t of layout.texts) if ([...t.text].length > LENS_MAX_CHARS) issues.push(`${t.name} longer than ${LENS_MAX_CHARS}`);
  return issues;
}

/** Plain-text picture of a layout for logs and the demo: rows by y, then x. */
export function layoutToText(layout: LensLayout): string[] {
  type Item = { x: number; y: number; s: string };
  const items: Item[] = [
    ...layout.texts.map((t) => ({ x: t.x, y: t.y, s: t.text })),
    ...layout.images.map((i) => ({ x: i.x, y: i.y, s: imageToText(i.image) })),
  ].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: Item[][] = [];
  for (const it of items) {
    const row = rows.find((r) => Math.abs(r[0]!.y - it.y) <= 20);
    if (row) row.push(it);
    else rows.push([it]);
  }
  return rows.map((r) => r.sort((a, b) => a.x - b.x).map((i) => i.s).join(' '));
}

function imageToText(ref: ImageRef): string {
  if (ref.kind === 'icon') return `<${ref.icon}>`;
  if (ref.kind === 'blocks') return `[${'█'.repeat(ref.filled)}${'▁'.repeat(Math.max(0, ref.total - ref.filled))}]`;
  return ref.selected ? `[▶${ref.label}◀]` : `[${ref.label}]`;
}
