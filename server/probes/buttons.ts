// npm run probe:buttons -- --chat <id> [--listen 180] [--no-ephemeral]
import { parseProbeArgs, requireNumber, runProbe } from '../src/cli.ts';
import { PickupBoard } from '../src/pickup.ts';
import { poll } from '../src/poller.ts';
import { handlePickupCallback, sendPickupButtons } from '../src/probes/buttons.ts';

await runProbe(
  'buttons',
  () => {
    const v = parseProbeArgs({ chat: { type: 'string' }, listen: { type: 'string', default: '180' }, 'no-ephemeral': { type: 'boolean', default: false } });
    return { chatId: requireNumber(v.chat, 'chat'), listen: requireNumber(v.listen, 'listen'), ephemeral: !v['no-ephemeral'] };
  },
  async ({ api, values, print, listenSignal }) => {
    const board = new PickupBoard({ kid: 'Ronan', at: '4:30', place: 'Daycare', recipients: [] });
    const msg = await sendPickupButtons(api, values.chatId, board);
    print('sent', `chat ${msg.chat.id} (${msg.chat.type}), message ${msg.message_id}`);
    print(`listening ${values.listen}s for button presses…`);
    await poll(api, {
      allowedUpdates: ['callback_query'],
      signal: listenSignal(values.listen),
      onUpdate: async (u) => {
        const cq = u.callback_query;
        if (cq?.message?.message_id === msg.message_id && cq.message.chat.id === msg.chat.id) print(await handlePickupCallback(api, cq, board, values.ephemeral));
      },
    });
    print('done listening');
  },
);
