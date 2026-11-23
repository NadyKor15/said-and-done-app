// Pure helpers for the lens (no SDK import, so the root test suite runs them in Node).
// The server sends a ready layout (containers with positions); this file validates it and
// decides the cheapest way to draw it: create once, rebuild when containers change,
// otherwise only upgrade the texts and images that changed.

export type ImageRef =
  | { kind: 'icon'; icon: 'team' | 'chat' | 'bell' | 'boy' | 'car' }
  | { kind: 'blocks'; filled: number; total: number }
  | { kind: 'option'; label: string; selected: boolean };

export interface TextBox {
  id: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  dim?: boolean;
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

export interface LensState {
  seq: number;
  tap: string | null;
  layout: LensLayout;
}

export const POLL_MS = 3000;
/**
 * Text brightness (SDK textColor 0-4, device default 4). Nadya's choice 23.11 ("2 · softer"):
 * the one main line of a frame a bit below full, every other line dimmer.
 */
export const MAIN_TEXT = 3;
export const DIM_TEXT = 2;

/** Brightness of each text box: the first box not marked dim is the main line, the rest are dim. */
export function textLevels(layout: LensLayout): Map<number, number> {
  const levels = new Map<number, number>();
  let mainTaken = false;
  for (const t of layout.texts) {
    const main = !mainTaken && !t.dim;
    if (main) mainTaken = true;
    levels.set(t.id, main ? MAIN_TEXT : DIM_TEXT);
  }
  return levels;
}
export const OPTION_BORDER_COLOR = 15;

export const WAITING: LensState = {
  seq: -1,
  tap: null,
  layout: {
    texts: [
      { id: 1, name: 'line1', x: 26, y: 35, w: 546, h: 40, text: 'Said & Done', capture: true },
      { id: 2, name: 'line2', x: 26, y: 79, w: 546, h: 40, text: 'Connecting…' },
    ],
    images: [],
  },
};

const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

function parseBox(v: unknown): v is Omit<TextBox, 'text'> {
  const b = v as Record<string, unknown>;
  return Boolean(b) && num(b.id) && typeof b.name === 'string' && num(b.x) && num(b.y) && num(b.w) && num(b.h);
}

function parseImageRef(v: unknown): ImageRef | null {
  const r = v as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  if (r.kind === 'icon' && ['team', 'chat', 'bell', 'boy', 'car'].includes(r.icon as string)) return { kind: 'icon', icon: r.icon as 'team' };
  if (r.kind === 'blocks' && num(r.filled) && num(r.total)) return { kind: 'blocks', filled: r.filled as number, total: r.total as number };
  if (r.kind === 'option' && typeof r.label === 'string' && typeof r.selected === 'boolean') return { kind: 'option', label: r.label, selected: r.selected };
  return null;
}

/** Validates what /lens/state or /lens/stream sent; null if it is not a lens state. */
export function parseLensState(value: unknown): LensState | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== 'object' || !num(v.seq)) return null;
  const layout = v.layout as Record<string, unknown> | undefined;
  if (!layout || !Array.isArray(layout.texts) || !Array.isArray(layout.images)) return null;
  const texts: TextBox[] = [];
  for (const t of layout.texts) {
    if (!parseBox(t) || typeof (t as TextBox).text !== 'string') return null;
    texts.push(t as TextBox);
  }
  const images: ImageBox[] = [];
  for (const i of layout.images) {
    const image = parseImageRef((i as ImageBox)?.image);
    if (!parseBox(i) || !image) return null;
    images.push({ ...(i as ImageBox), image });
  }
  if (texts.filter((t) => t.capture).length !== 1) return null;
  return { seq: v.seq as number, tap: typeof v.tap === 'string' ? v.tap : null, layout: { texts, images } };
}

/** Same containers in the same places (content may differ). */
export function sameShape(a: LensLayout, b: LensLayout): boolean {
  const key = (l: LensLayout) => {
    const levels = textLevels(l);
    return JSON.stringify([
      l.texts.map((t) => [t.id, t.name, t.x, t.y, t.w, t.h, t.border ?? 0, t.padding ?? 0, Boolean(t.capture), levels.get(t.id)]),
      l.images.map((i) => [i.id, i.name, i.x, i.y, i.w, i.h]),
    ]);
  };
  return key(a) === key(b);
}

export type DrawPlan =
  | { kind: 'none' }
  | { kind: 'create' | 'rebuild'; layout: LensLayout }
  | { kind: 'upgrade'; texts: TextBox[]; images: ImageBox[] };

export function planDraw(prev: LensLayout | null, next: LensLayout): DrawPlan {
  if (!prev) return { kind: 'create', layout: next };
  if (!sameShape(prev, next)) return { kind: 'rebuild', layout: next };
  const texts = next.texts.filter((t, i) => t.text !== prev.texts[i]!.text);
  const images = next.images.filter((im, i) => JSON.stringify(im.image) !== JSON.stringify(prev.images[i]!.image));
  return texts.length || images.length ? { kind: 'upgrade', texts, images } : { kind: 'none' };
}

/**
 * Characters the G2 font does not draw, replaced by ones it does. Checked in the Even Hub
 * simulator 0.9.5 (its missing-glyph handling follows the firmware): "✓" draws nothing, "√" draws.
 */
const DEVICE_GLYPHS: Record<string, string> = { '✓': '√', '✔': '√' };

export function deviceText(text: string): string {
  return [...text].map((ch) => DEVICE_GLYPHS[ch] ?? ch).join('');
}

/** Fields of the SDK TextContainerProperty for one text box (level from textLevels). */
export function textContainer(t: TextBox, level: number = t.dim ? DIM_TEXT : MAIN_TEXT) {
  return {
    xPosition: t.x,
    yPosition: t.y,
    width: t.w,
    height: t.h,
    borderWidth: t.border ?? 0,
    borderColor: t.border ? OPTION_BORDER_COLOR : 0,
    borderRadius: 0,
    paddingLength: t.padding ?? 0,
    containerID: t.id,
    containerName: t.name,
    content: deviceText(t.text),
    isEventCapture: t.capture ? 1 : 0,
    textColor: level,
  };
}

/** Fields of the SDK ImageContainerProperty for one image box. */
export function imageContainer(i: ImageBox) {
  return { xPosition: i.x, yPosition: i.y, width: i.w, height: i.h, containerID: i.id, containerName: i.name };
}

export type LensAction = 'click' | 'up' | 'down';
