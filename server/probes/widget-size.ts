// npm run widget:size — checks the widget against Telegram's limits. No network.
import { loadWidgetHtml, widgetSize, COMPRESSED_LIMIT, HTML_LIMIT } from '../src/widget-html.ts';

const size = widgetSize(loadWidgetHtml());
console.log(`widget/card.html: ${size.bytes} bytes (limit ${HTML_LIMIT}), ${size.compressed} after zlib level 9 (limit ${COMPRESSED_LIMIT}) → ${size.ok ? 'OK' : 'TOO LARGE'}`);
if (!size.ok) process.exitCode = 1;
