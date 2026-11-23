// npm run probe:datetime -- --chat <id> [--at 2026-11-24T11:30:00-05:00 | --at <unix>] [--format t] [--tz America/New_York] [--zone ET]
import { parseProbeArgs, requireNumber, runProbe } from '../src/cli.ts';
import { isValidDateTimeFormat, parseWhen } from '../src/datetime.ts';
import { sendDateTime } from '../src/probes/datetime.ts';

await runProbe(
  'datetime',
  () => {
    const v = parseProbeArgs({ chat: { type: 'string' }, at: { type: 'string' }, format: { type: 'string', default: 't' }, tz: { type: 'string', default: 'America/New_York' }, zone: { type: 'string', default: 'ET' } });
    if (!isValidDateTimeFormat(v.format)) throw new Error('--format must match r|w?[dD]?[tT]?');
    const at = v.at ? parseWhen(v.at) : Math.ceil(Date.now() / 1000 / 1800) * 1800 + 1800; // next half hour + 30 min
    return { chatId: requireNumber(v.chat, 'chat'), at, format: v.format, tz: v.tz, zone: v.zone };
  },
  async ({ api, values, print }) => {
    const res = await sendDateTime(api, values.chatId, values.at, { format: values.format, timeZone: values.tz, zoneLabel: values.zone });
    print('date_time', res);
  },
);
