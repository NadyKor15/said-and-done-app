// Runs the glasses app in the Even Hub simulator (local devDependency) against our lens server,
// takes a glasses screenshot of eight frames of the demo day through the simulator's automation
// API and checks that a tap and both swipes reach POST /lens/tap.
// The simulator ends by itself after 60 s (perl alarm before exec); the servers are closed here.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
// npm run sim:shots [-- <out dir>]   (macOS arm64; opens the simulator window for about a minute)
const repo = decodeURIComponent(new URL('..', import.meta.url).pathname).replace(/\/$/, '');
const outDir = process.argv[2] ?? `${repo}/docs/simulator-shots`;
const glasses = `${repo}/glasses`;
mkdirSync(outDir, { recursive: true });
const { LensHub } = await import(`${repo}/server/src/core/lens-hub.ts`);
const { systemClock } = await import(`${repo}/server/src/core/clock.ts`);
const { createHttpServer } = await import(`${repo}/server/src/http.ts`);
const { loadWidgetHtml } = await import(`${repo}/server/src/widget-html.ts`);
const { runDemoDay } = await import(`${repo}/server/src/demo/day.ts`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const lens = new LensHub(systemClock);
const taps: string[] = [];
const recorder = { id: 'sim', onLens: async (a: string) => void taps.push(a) };
const http = createHttpServer({ widgetHtml: loadWidgetHtml(), lens });
await new Promise<void>((r) => http.listen(8787, '127.0.0.1', r));

process.env.VITE_SERVER_URL = 'http://localhost:8787';
const { createServer } = await import(`${glasses}/node_modules/vite/dist/node/index.js`);
const vite = await createServer({ root: glasses, configFile: `${glasses}/vite.config.ts`, server: { host: '127.0.0.1', port: 5199, strictPort: true }, logLevel: 'warn' });
await vite.listen();

const bin = `${glasses}/node_modules/@evenrealities/sim-darwin-arm64/bin/evenhub-simulator`;
const sim = spawn('perl', ['-e', 'alarm shift; exec @ARGV', '60', bin, 'http://127.0.0.1:5199', '--automation-port', '9898', '--no-glow'], { stdio: ['ignore', 'pipe', 'pipe'] });
let simLog = '';
sim.stdout.on('data', (d) => (simLog += d));
sim.stderr.on('data', (d) => (simLog += d));
const simExit = new Promise<number | null>((r) => sim.on('exit', (code, signal) => r(code ?? (signal ? -1 : null))));

const api = 'http://127.0.0.1:9898';
const report: Record<string, unknown> = { shots: [] as string[] };
try {
  let up = false;
  for (let i = 0; i < 60 && !up; i++) {
    try { up = (await (await fetch(`${api}/api/ping`)).text()).includes('pong'); } catch { await sleep(500); }
  }
  report.simulatorUp = up;
  if (up) {
    await sleep(5000); // app loads, connects the stream, draws "Connecting…" then idle
    const { frames } = await runDemoDay();
    const pick = (kind: string, pred: (l: string[]) => boolean = () => true) => frames.find((f: any) => f.kind === kind && pred(f.lines));
    const chosen: Array<[string, any]> = [
      ['1-team', pick('team', (l) => l.includes('Anya: silent'))],
      ['2-decision', pick('decision', (l) => l.at(-1) === '[Yes] [No] [▶3%◀]')],
      ['3-quiet', pick('quiet', (l) => l.length === 3)],
      ['4-pickup', pick('pickup', (l) => l.at(-1).endsWith('✓'))],
      ['5-approach', pick('approach', (l) => l[0].includes('3 min'))],
      ['6-arrived', frames.at(-1)],
      ['7-confirm', pick('confirm')],
      ['8-notice', pick('notice')],
    ];
    for (const [name, f] of chosen) {
      lens.show(f.frame, recorder);
      await sleep(3000);
      const png = Buffer.from(await (await fetch(`${api}/api/screenshot/glasses`)).arrayBuffer());
      writeFileSync(`${outDir}/${name}.png`, png);
      (report.shots as string[]).push(`${name}.png ${png.length} bytes`);
    }
    for (const action of ['click', 'down', 'up']) {
      const r = await fetch(`${api}/api/input`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) });
      report[`input_${action}`] = r.status;
      await sleep(1200);
    }
    report.tapsReachedServer = [...taps];
    report.console = await (await fetch(`${api}/api/console`)).text();
  }
} finally {
  await vite.close();
  await new Promise<void>((r) => http.close(() => r()));
}
report.simExit = await simExit;
report.simLogTail = simLog.split('\n').slice(-15).join('\n');
writeFileSync(`${outDir}/report.json`, JSON.stringify(report, null, 1));
console.log(JSON.stringify({ up: report.simulatorUp, shots: report.shots, taps: report.tapsReachedServer, inputs: [report.input_click, report.input_down, report.input_up], simExit: report.simExit }, null, 1));
process.exit(0);
