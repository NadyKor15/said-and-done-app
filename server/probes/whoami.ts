// npm run probe:whoami — getMe (the only probe this repo runs live on its own).
import { parseProbeArgs, runProbe } from '../src/cli.ts';
import { whoami } from '../src/probes/whoami.ts';

await runProbe('whoami', () => parseProbeArgs({}), async ({ api, print }) => {
  print('getMe', await whoami(api));
});
