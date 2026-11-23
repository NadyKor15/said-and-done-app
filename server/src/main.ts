// npm run server [-- --no-bot] [--target lat,lon]
// Day-1 skeleton: HTTP for the glasses app and the widget preview, plus the bot on long polling.
// It greets people who join and turns live location into lens lines; the five moments of the
// day are built on top of the probes (server/src/probes) once they pass live.

import { parseArgs } from 'node:util';
import { createHttpServer } from './http.ts';
import { lensView, type LensView } from './lens.ts';
import { parseLatLon } from './geo.ts';
import { poll } from './poller.ts';
import { createBotApi, type TgBotFullInfo } from './telegram.ts';
import { getBotToken } from './vault.ts';
import { assertWidgetFits, loadWidgetHtml } from './widget-html.ts';
import { handleJoinUpdate } from './probes/invite.ts';
import { LocationTracker } from './probes/location.ts';
import { summarizeBusiness } from './probes/business.ts';

const { values } = parseArgs({
  options: { 'no-bot': { type: 'boolean', default: false }, port: { type: 'string', default: process.env.PORT ?? '8787' }, target: { type: 'string' } },
});

const widgetHtml = loadWidgetHtml();
assertWidgetFits(widgetHtml);

let lens: LensView = lensView(['Said & Done', 'Say one phrase —', 'everyone gets their part'], null);
const server = createHttpServer({ widgetHtml, getLens: () => lens });
const port = Number(values.port);
server.listen(port, () => console.log(`http on :${port} — /glasses/state, /widget/preview?state=open|mine|taken|live|done`));

if (!values['no-bot']) {
  let token = '';
  try {
    token = await getBotToken();
    const api = createBotApi({ token });
    const me = await api.call<TgBotFullInfo>('getMe');
    const tracker = values.target ? new LocationTracker(parseLatLon(values.target)) : null;
    console.log(`bot @${me.username ?? me.id} polling…`);
    const stop = new AbortController();
    process.once('SIGINT', () => {
      stop.abort();
      server.close();
    });
    await poll(api, {
      allowedUpdates: ['message', 'edited_message', 'callback_query', 'widget_query', 'business_connection', 'business_message'],
      signal: stop.signal,
      onUpdate: async (u) => {
        const join = await handleJoinUpdate(api, u, me.username ?? '', true);
        if (join) return console.log(api.redact(join));
        const loc = tracker?.handle(u);
        if (loc) {
          lens = lensView(loc.lens, null);
          return console.log(loc.line);
        }
        const biz = summarizeBusiness(u);
        if (biz) console.log(biz);
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(token ? msg.split(token).join('<token>') : msg);
    process.exitCode = 1;
    server.close();
  }
}
