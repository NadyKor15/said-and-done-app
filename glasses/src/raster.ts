// Pixels for image containers, as raw Gray8 (one byte per pixel, 0 = off, 255 = brightest).
// The glasses show 16 levels of green; we use one lit level and off, like the pixel art of the mock.

import { GLYPH_ADVANCE, GLYPH_COLS, GLYPHS } from './font.ts';
import { ICONS } from './icons.ts';
import type { ImageRef } from './display.ts';

/** Lit pixel: about 60 % of full (level 9 of 15) — Nadya's "2 · softer" choice, 23.11. */
export const ON = 153;
export const ICON_CELL = 2;
export const LABEL_SCALE = 3;
const CAP_ROWS = 8;
const BLOCK_GAP = 5;
const EMPTY_BAR = 4;
const OPTION_BORDER = 4;

function fill(px: Uint8Array, w: number, x0: number, y0: number, rw: number, rh: number, v: number): void {
  for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) if (x >= 0 && x < w && y >= 0 && y * w + x < px.length) px[y * w + x] = v;
}

export function rasterize(ref: ImageRef, w: number, h: number): Uint8Array {
  const px = new Uint8Array(w * h);
  if (ref.kind === 'icon') {
    const icon = ICONS[ref.icon];
    icon.rows.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) if (row[c] === '#') fill(px, w, c * ICON_CELL, r * ICON_CELL, ICON_CELL, ICON_CELL, ON);
    });
    return px;
  }
  if (ref.kind === 'blocks') {
    const total = Math.max(1, ref.total);
    const bw = Math.floor((w - (total - 1) * BLOCK_GAP) / total);
    for (let i = 0; i < total; i++) {
      const x = i * (bw + BLOCK_GAP);
      if (i < ref.filled) fill(px, w, x, 0, bw, h, ON);
      else fill(px, w, x, h - EMPTY_BAR, bw, EMPTY_BAR, ON);
    }
    return px;
  }
  // a reply option: selected = the whole box lit with the letters knocked out (the mock's "3%"),
  // otherwise a 4 px frame with lit letters
  if (ref.selected) px.fill(ON);
  else {
    fill(px, w, 0, 0, w, OPTION_BORDER, ON);
    fill(px, w, 0, h - OPTION_BORDER, w, OPTION_BORDER, ON);
    fill(px, w, 0, 0, OPTION_BORDER, h, ON);
    fill(px, w, w - OPTION_BORDER, 0, OPTION_BORDER, h, ON);
  }
  const ink = ref.selected ? 0 : ON;
  const chars = [...ref.label];
  const textW = (chars.length * GLYPH_ADVANCE - (GLYPH_ADVANCE - GLYPH_COLS)) * LABEL_SCALE;
  const x0 = Math.floor((w - textW) / 2);
  const y0 = Math.floor((h - CAP_ROWS * LABEL_SCALE) / 2);
  chars.forEach((ch, i) => {
    const glyph = GLYPHS[ch] ?? GLYPHS['?']!;
    glyph.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) {
        if (row[c] === '#') fill(px, w, x0 + (i * GLYPH_ADVANCE + c) * LABEL_SCALE, y0 + r * LABEL_SCALE, LABEL_SCALE, LABEL_SCALE, ink);
      }
    });
  });
  return px;
}

/** Text picture of a raster for tests and debugging ("#" = lit). */
export function rasterToRows(px: Uint8Array, w: number): string[] {
  const rows: string[] = [];
  for (let y = 0; y * w < px.length; y++) rows.push([...px.subarray(y * w, (y + 1) * w)].map((v) => (v ? '#' : '.')).join(''));
  return rows;
}
