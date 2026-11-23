// The Telegram HTML widget (Bot API 10.4): fixed HTML + chat state written by the bot.
// Limits (core.telegram.org/bots/widgets, "Limits"): <= 32768 bytes of UTF-8 HTML and
// <= 4096 bytes after zlib level 9. Node's zlib can differ from the server's by a few dozen
// bytes, so we keep a margin and the README gives the exact Python check.

import { readFileSync } from 'node:fs';
import { deflateSync, constants } from 'node:zlib';
import type { PickupCardState } from './pickup.ts';

export const WIDGET_PATH = new URL('../../widget/card.html', import.meta.url);
export const HTML_LIMIT = 32_768;
export const COMPRESSED_LIMIT = 4_096;
export const COMPRESSED_MARGIN = 96;

export function loadWidgetHtml(path: URL | string = WIDGET_PATH): string {
  return readFileSync(path, 'utf8');
}

export interface WidgetSize {
  bytes: number;
  compressed: number;
  ok: boolean;
}

export function widgetSize(html: string): WidgetSize {
  const raw = Buffer.from(html, 'utf8');
  const compressed = deflateSync(raw, { level: constants.Z_BEST_COMPRESSION }).length;
  const ok = raw.length <= HTML_LIMIT && compressed <= COMPRESSED_LIMIT - COMPRESSED_MARGIN && !html.includes('\u0000');
  return { bytes: raw.length, compressed, ok };
}

export function assertWidgetFits(html: string): WidgetSize {
  const size = widgetSize(html);
  if (!size.ok) {
    throw new Error(`widget too large or invalid: ${size.bytes} bytes, ${size.compressed} compressed (limits ${HTML_LIMIT} / ${COMPRESSED_LIMIT - COMPRESSED_MARGIN} with margin)`);
  }
  return size;
}

/**
 * A browser preview: the widget with a stand-in TelegramWidget object in front of its script
 * (the pattern from the widgets guide, "A first look in a browser"). Never sent to Telegram.
 */
export function previewHtml(html: string, state: PickupCardState | null, viewer: { id: number; first_name: string } | null): string {
  const standIn =
    '<script>window.TelegramWidget={profile:1,isProfileAtLeast:function(n){return n<=1},colorScheme:"dark",themeParams:{},' +
    'isActive:true,isPreview:false,isForward:false,chatType:"private",' +
    `viewer:${JSON.stringify(viewer)},chatData:${JSON.stringify(state ? JSON.stringify(state) : null)},publicData:null,wallet:null,` +
    'contentSafeAreaInset:{top:0,right:0,bottom:0,left:0,cornerLeft:0,cornerRight:0},' +
    'onEvent:function(){},offEvent:function(){},ready:function(){},' +
    'request:function(d){console.log("request",d);return Promise.resolve({result:null})}};</script>';
  // In a browser vw is the window, not the bubble: pin the design unit to 1px at a 374 px card.
  const page = html
    .replace('</style>', ':root{--u:1px}</style>')
    .replace('<body>', '<body style="width:390px;padding:16px 8px;background:#111620">');
  return page.replace('<script>', `${standIn}<script>`);
}
