// npm run server -- --config said-and-done.config.json   bot on long polling + HTTP for the glasses
// npm run server -- --no-bot                              HTTP only, idle lens
// npm run server -- --demo [--every 4]                    HTTP only, the lens cycles through the demo day
//
// One long-polling loop hands every update to the day (server/src/core/day.ts).
// Logs carry ids, types and sizes only, never message text.

import { parseArgs } from 'node:util';
import { loadConfig } from './config.ts';
import { systemClock } from './core/clock.ts';
import { SaidAndDone } from './core/day.ts';
import { LensHub } from './core/lens-hub.ts';
import { RulePlanner } from './core/planner.ts';
import { Roster } from './core/roster.ts';
import { runDemoDay } from './demo/day.ts';
import { createHttpServer } from './http.ts';
import { poll, type UpdateType } from './poller.ts';
import { loadRosterState, saveRosterState } from './state-file.ts';
import { createLocalStt } from './stt-local.ts';
import { createBotApi } from './telegram.ts';
import { getBotToken } from './vault.ts';
import { assertWidgetFits, loadWidgetHtml } from './widget-html.ts';

const { values } = parseArgs({
  options: {
    'no-bot': { type: 'boolean', default: false },
    demo: { type: 'boolean', default: false },
    every: { type: 'string', default: '4' },
    port: { type: 'string', default: process.env.PORT ?? '8787' },
    /** Interface for /lens/*: loopback by default — a tap there can reply as her. */
    host: { type: 'string', default: '127.0.0.1' },
    config: { type: 'string' },
    /** "local" = voice notes through the on-device `stt-local` command; omitted = voice notes are refused politely. */
    stt: { type: 'string' },
    /** Who has joined, kept across restarts (git-ignored). */
    state: { type: 'string', default: 'said-and-done.state.json' },
  },
});

const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
const widgetHtml = loadWidgetHtml();
assertWidgetFits(widgetHtml);
const lens = new LensHub(systemClock);
const server = createHttpServer({ widgetHtml, lens });
const port = Number(values.port);
server.listen(port, values.host, () => log(`http on ${values.host}:${port} — /lens/state, /lens/stream, POST /lens/tap, /widget/preview`));

const stop = new AbortController();
process.once('SIGINT', () => {
  stop.abort();
  server.close();
});

if (values.demo) {
  const { frames } = await runDemoDay();
  let i = 0;
  const show = () => {
    lens.show(frames[i % frames.length]!.frame, null);
    i += 1;
  };
  show();
  const timer = setInterval(show, Math.max(1, Number(values.every)) * 1000);
  stop.signal.addEventListener('abort', () => clearInterval(timer));
  log(`demo: cycling ${frames.length} frames every ${values.every} s`);
} else if (!values['no-bot']) {
  let token = '';
  try {
    if (!values.config) throw new Error('--config <file> is required for the bot (see said-and-done.example.json)');
    const cfg = loadConfig(values.config);
    token = await getBotToken();
    const api = createBotApi({ token });
    if (values.stt !== undefined && values.stt !== 'local') throw new Error('--stt accepts only "local"');
    const stt = values.stt === 'local' ? createLocalStt({ api, token }) : undefined;
    const statePath = values.state!;
    const roster = new Roster(cfg.people, { onChange: (s) => saveRosterState(statePath, s) });
    const skipped = roster.restore(loadRosterState(statePath));
    log(`roster: ${Object.keys(roster.snapshot()).length} joined restored from ${statePath}${skipped.length ? `, skipped ${skipped.join(', ')}` : ''}`);
    const app = new SaidAndDone(
      { api, clock: systemClock, planner: new RulePlanner(), roster, lens, config: cfg.day, log },
      { kids: cfg.kids, widgetHtml: () => widgetHtml, stt },
    );
    log(`voice notes: ${stt ? 'stt-local' : 'off'}`);
    const ticker = setInterval(() => void app.tick().catch((err: unknown) => log(`tick failed: ${err instanceof Error ? err.message : 'error'}`)), 30_000);
    stop.signal.addEventListener('abort', () => clearInterval(ticker));
    const allowed: UpdateType[] = ['message', 'edited_message', 'callback_query', 'business_connection', 'business_message', 'edited_business_message', 'deleted_business_messages'];
    if (cfg.day.widgets) allowed.push('widget_query');
    log('bot polling…');
    await poll(api, {
      allowedUpdates: allowed,
      signal: stop.signal,
      onUpdate: (u) => app.handleUpdate(u),
      onError: (err, u) => log(api.redact(`update ${u.update_id} failed: ${err instanceof Error ? err.message : String(err)}`)),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(token ? msg.split(token).join('<token>') : msg);
    process.exitCode = 1;
    server.close();
  }
}
