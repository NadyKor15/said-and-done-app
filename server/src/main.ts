// npm run server -- --config said-and-done.config.json   bot on long polling + HTTP for the glasses
// npm run server -- --no-bot                              HTTP only, idle lens
// npm run server -- --demo [--every 4]                    HTTP only, the lens cycles through the demo day
// npm run server -- --config … --stt local --lens-key --audio [--host <tailnet ip>]
//                                                         + her voice from the glasses mic (POST /lens/audio)
//
// Speech to text follows "sttLanguage" in the config: "auto"/"ru" (default) = on-device `stt-local`;
// "en" = Groq whisper-large-v3 with language=en, a CLOUD call (key: SAID_DONE_GROQ_KEY or the vault,
// see server/src/vault.ts), logged per phrase as `stt: groq(en) cloud`. With "sttEnglish": {"engine":
// "local-then-groq", "localModel", "localRevision"} English is read first on this Mac by parakeet v2
// (pinned snapshot from the local cache, `stt: parakeet-v2(en) local`); Groq only when that fails.
//
// --lens-key reads the lens key (SAID_DONE_LENS_KEY or the vault, see server/src/vault.ts): every /lens/* call then
// needs it. Listening beyond loopback (--host) requires it; /lens/* answers loopback and tailnet only.
//
// One long-polling loop hands every update to the day (server/src/core/day.ts).
// Logs carry ids, types and sizes only, never message text.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig } from './config.ts';
import { systemClock } from './core/clock.ts';
import { SaidAndDone } from './core/day.ts';
import { LensHub } from './core/lens-hub.ts';
import { RulePlanner } from './core/planner.ts';
import { Roster } from './core/roster.ts';
import { runDemoDay } from './demo/day.ts';
import { createHttpServer, isLoopbackOrTailnet, type HttpDeps } from './http.ts';
import { LensAudio } from './lens-audio.ts';
import { poll, type UpdateType } from './poller.ts';
import { loadRosterState, saveRosterState } from './state-file.ts';
import { createParakeetLocal, DEFAULT_HF_HOME, snapshotDir } from './stt-en-local.ts';
import { chooseStt, createGroqStt, withNameSnap } from './stt-groq.ts';
import { createLocalStt, createPcmStt, runCommand } from './stt-local.ts';
import { createBotApi } from './telegram.ts';
import { getBotToken, getGroqKey, getLensKey } from './vault.ts';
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
    /** "local" = voice on (engine by config sttLanguage: stt-local, or Groq cloud for "en"); omitted = voice notes are refused politely. */
    stt: { type: 'string' },
    /** Who has joined, kept across restarts (git-ignored). */
    state: { type: 'string', default: 'said-and-done.state.json' },
    /** Read LENS_KEY from the vault; /lens/* then needs it (header x-lens-key or ?key=). */
    'lens-key': { type: 'boolean', default: false },
    /** Her voice from the glasses mic: POST /lens/audio → speech to text → the same words path as Telegram. */
    audio: { type: 'boolean', default: false },
  },
});

const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
const widgetHtml = loadWidgetHtml();
assertWidgetFits(widgetHtml);
const lens = new LensHub(systemClock);
const loopbackHost = ['127.0.0.1', '::1', 'localhost'].includes(values.host!);
if (!loopbackHost && !values['lens-key']) throw new Error(`--host ${values.host} needs --lens-key: a tap or a phrase on /lens/* acts as her`);
if (!loopbackHost && values.host !== '0.0.0.0' && !isLoopbackOrTailnet(values.host)) log(`warning: ${values.host} is not a tailnet address; /lens/* still answers only loopback and tailnet peers`);
if (values.audio && (values['no-bot'] || values.demo || values.stt !== 'local' || !values['lens-key'])) {
  throw new Error('--audio needs the bot (--config), --stt local and --lens-key');
}
const lensKey = values['lens-key'] ? await getLensKey() : undefined;
const cfgForPreview = values.config && !values['no-bot'] && !values.demo ? loadConfig(values.config) : null;
const httpDeps: HttpDeps = {
  widgetHtml,
  lens,
  lensKey,
  log,
  preview: cfgForPreview
    ? { kid: cfgForPreview.kids[0]?.name ?? 'your kid', place: cfgForPreview.day.daycare.name, family: cfgForPreview.people.filter((p) => p.circle === 'family').map((p) => p.name) }
    : undefined,
};
const server = createHttpServer(httpDeps);
const port = Number(values.port);
server.listen(port, values.host, () => log(`http on ${values.host}:${port} — /lens/state, /lens/stream, POST /lens/tap, /widget/preview${lensKey ? ', lens key on' : ''}`));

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
    const cfg = cfgForPreview ?? loadConfig(values.config);
    token = await getBotToken();
    const api = createBotApi({ token });
    if (values.stt !== undefined && values.stt !== 'local') throw new Error('--stt accepts only "local"');
    const en = cfg.sttEnglish;
    if (cfg.sttLanguage === 'en' && en.engine === 'local-then-groq' && !existsSync(join(snapshotDir(DEFAULT_HF_HOME, en.localModel!, en.localRevision!), 'model.safetensors'))) {
      log(`warning: ${en.localModel}@${en.localRevision!.slice(0, 7)} is not in the local cache; English will go to Groq`);
    }
    const voice = chooseStt(cfg.sttLanguage, {
      local: runCommand('stt-local', 120_000),
      groq: (onSend) => createGroqStt({ getKey: getGroqKey, language: 'en', onSend }),
      localEn: en.engine === 'local-then-groq' ? withNameSnap(createParakeetLocal({ model: en.localModel!, revision: en.localRevision! }), en.nameSnap ? cfg.people : null, log) : undefined,
      log,
    });
    const stt = values.stt === 'local' ? createLocalStt({ api, token, run: voice.run }) : undefined;
    const statePath = values.state!;
    const roster = new Roster(cfg.people, { onChange: (s) => saveRosterState(statePath, s) });
    const skipped = roster.restore(loadRosterState(statePath));
    log(`roster: ${Object.keys(roster.snapshot()).length} joined restored from ${statePath}${skipped.length ? `, skipped ${skipped.join(', ')}` : ''}`);
    const app = new SaidAndDone(
      { api, clock: systemClock, planner: new RulePlanner(), roster, lens, config: cfg.day, log },
      { kids: cfg.kids, widgetHtml: () => widgetHtml, stt },
    );
    log(`voice notes: ${stt ? `${voice.label} (sttLanguage ${cfg.sttLanguage})` : 'off'}`);
    if (values.audio) {
      httpDeps.audio = new LensAudio({ lens, clock: systemClock, stt: createPcmStt({ run: voice.run }), say: (text) => app.say(text), log });
      log(`voice from the glasses: on (POST /lens/audio, ${voice.label})`);
    }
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
