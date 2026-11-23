// npm run probe:group -- --chat <group id> [--text "…"] [--label "Got it"] [--expect 9] [--listen 300] [--no-ephemeral]
import { AckTally } from '../src/ack.ts';
import { parseProbeArgs, requireNumber, runProbe } from '../src/cli.ts';
import { poll } from '../src/poller.ts';
import { DEFAULT_GROUP_TEXT, expectedMembers, handleAckCallback, sendAckMessage } from '../src/probes/group.ts';

await runProbe(
  'group',
  () => {
    const v = parseProbeArgs({
      chat: { type: 'string' },
      text: { type: 'string', default: DEFAULT_GROUP_TEXT },
      label: { type: 'string', default: 'Got it' },
      expect: { type: 'string' },
      listen: { type: 'string', default: '300' },
      'no-ephemeral': { type: 'boolean', default: false },
    });
    return {
      chatId: requireNumber(v.chat, 'chat'),
      text: v.text,
      label: v.label,
      expect: v.expect ? requireNumber(v.expect, 'expect') : null,
      listen: requireNumber(v.listen, 'listen'),
      ephemeral: !v['no-ephemeral'],
    };
  },
  async ({ api, values, print, listenSignal }) => {
    const expected = await expectedMembers(api, values.chatId, values.expect);
    const tally = new AckTally({ expected });
    const msg = await sendAckMessage(api, values.chatId, values.text, values.label, tally);
    print('sent', `chat ${msg.chat.id} (${msg.chat.type}), message ${msg.message_id}, expecting ${expected}`);
    print(`listening ${values.listen}s for "${values.label}" presses…`);
    await poll(api, {
      allowedUpdates: ['callback_query'],
      signal: listenSignal(values.listen),
      onUpdate: async (u) => {
        if (!u.callback_query) return;
        const line = await handleAckCallback(api, u.callback_query, { messageId: msg.message_id, chatId: msg.chat.id, base: values.text, label: values.label, tally, ephemeral: values.ephemeral });
        if (line) print(line);
      },
    });
    print('result', tally.summary());
  },
);
