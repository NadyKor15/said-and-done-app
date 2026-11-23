// npm run probe:business -- [--listen 900]   (print only; nothing is sent on anyone's behalf)
import { parseProbeArgs, requireNumber, runProbe } from '../src/cli.ts';
import { poll } from '../src/poller.ts';
import { BUSINESS_UPDATES, summarizeBusiness } from '../src/probes/business.ts';

await runProbe(
  'business',
  () => {
    const v = parseProbeArgs({ listen: { type: 'string', default: '900' } });
    return { listen: requireNumber(v.listen, 'listen') };
  },
  async ({ api, values, print, listenSignal }) => {
    const me = await api.call<{ can_connect_to_business?: boolean; username?: string }>('getMe');
    print('can_connect_to_business', String(me.can_connect_to_business ?? 'not reported'));
    print(`listening ${values.listen}s for ${BUSINESS_UPDATES.join(', ')}…`);
    await poll(api, {
      allowedUpdates: [...BUSINESS_UPDATES],
      signal: listenSignal(values.listen),
      onUpdate: (u) => {
        const line = summarizeBusiness(u);
        if (line) print(line);
      },
    });
    print('done listening');
  },
);
