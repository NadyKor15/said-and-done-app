// npm run probe:location -- --target <lat,lon> [--place Daycare] [--radius 80] [--listen 900]
import { parseProbeArgs, requireNumber, runProbe } from '../src/cli.ts';
import { parseLatLon } from '../src/geo.ts';
import { poll } from '../src/poller.ts';
import { LocationTracker } from '../src/probes/location.ts';

await runProbe(
  'location',
  () => {
    const v = parseProbeArgs({ target: { type: 'string' }, place: { type: 'string', default: 'Daycare' }, radius: { type: 'string', default: '80' }, listen: { type: 'string', default: '900' } });
    if (!v.target) throw new Error('--target <lat,lon> is required');
    return { target: parseLatLon(v.target), place: v.place, radius: requireNumber(v.radius, 'radius'), listen: requireNumber(v.listen, 'listen') };
  },
  async ({ api, values, print, listenSignal }) => {
    const tracker = new LocationTracker(values.target, values.place, values.radius);
    print(`listening ${values.listen}s for locations sent to the bot (message + edited_message)…`);
    await poll(api, {
      allowedUpdates: ['message', 'edited_message'],
      signal: listenSignal(values.listen),
      onUpdate: (u) => {
        const r = tracker.handle(u);
        if (r) print(r.line, { lens: r.lens });
      },
    });
    print('done listening');
  },
);
