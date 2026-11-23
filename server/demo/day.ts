// npm run demo:day — the whole approved day on a fake clock against an in-memory Bot API.
// No network, no vault. Prints every lens frame in order.

import { runDemoDay, type DemoFrame } from '../src/demo/day.ts';

const WIDTH = 34;

function box(frame: DemoFrame): string {
  const title = `── ${frame.time} · ${frame.kind} `;
  const lines = [`┌${title}${'─'.repeat(Math.max(0, WIDTH - [...title].length))}`];
  for (const l of frame.lines) lines.push(`│ ${l}`);
  if (frame.tap && !frame.lines.includes(frame.tap)) lines.push(`│ (${frame.tap})`);
  lines.push(`└${'─'.repeat(WIDTH)}`);
  return lines.join('\n');
}

let n = 0;
const result = await runDemoDay({
  onStep: (time, line) => console.log(`\n${time}  ${line}`),
  onFrame: (frame) => console.log(`${box(frame)}  #${++n}`),
});
const sent = result.demo.api.calls.filter((c) => /^(send|edit)/.test(c.method)).length;
console.log(`\n${result.frames.length} lens frames, ${sent} Telegram sends/edits (in memory), ${result.demo.log.length} log lines`);
