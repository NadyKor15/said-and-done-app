// npm run probe:invite -- [--payload family] [--listen 300] [--greet]
import { parseProbeArgs, requireNumber, runProbe } from '../src/cli.ts';
import { poll } from '../src/poller.ts';
import { handleJoinUpdate, inviteLinks } from '../src/probes/invite.ts';

await runProbe(
  'invite',
  () => {
    const v = parseProbeArgs({ payload: { type: 'string', default: 'family' }, listen: { type: 'string' }, greet: { type: 'boolean', default: false } });
    return { payload: v.payload, listen: v.listen ? requireNumber(v.listen, 'listen') : null, greet: v.greet };
  },
  async ({ api, values, print, listenSignal }) => {
    const links = await inviteLinks(api, values.payload);
    print('links', links);
    if (values.listen == null) return;
    print(`listening ${values.listen}s for /start and botinvite service messages${values.greet ? ' (greeting each)' : ''}…`);
    await poll(api, {
      allowedUpdates: ['message'],
      signal: listenSignal(values.listen),
      onUpdate: async (u) => {
        const line = await handleJoinUpdate(api, u, links.username, values.greet);
        if (line) print(line);
      },
    });
    print('done listening');
  },
);
