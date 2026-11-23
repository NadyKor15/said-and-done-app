// npm run probe:widget -- --chat <id> [--chat <id2> …] [--sequence open,taken] [--delay 3] [--who Mike]
// npm run probe:widget -- --chat <id> [--chat <id2> …] --listen 180   (wait for presses inside the card)
import { parseProbeArgs, requireNumber, runProbe, sleep } from '../src/cli.ts';
import { poll } from '../src/poller.ts';
import type { PickupStage } from '../src/pickup.ts';
import { loadWidgetHtml } from '../src/widget-html.ts';
import { clockLabel, handleWidgetQuery, resolveRecipients, runSequence, sendCards } from '../src/probes/widget.ts';

const STAGES: PickupStage[] = ['open', 'taken', 'live', 'done'];

await runProbe(
  'widget',
  () => {
    const v = parseProbeArgs({
      chat: { type: 'string', multiple: true },
      sequence: { type: 'string', default: 'open,taken' },
      delay: { type: 'string', default: '3' },
      who: { type: 'string', default: 'Mike' },
      listen: { type: 'string' },
    });
    const chatIds = (v.chat ?? []).map((c) => requireNumber(c, 'chat'));
    if (!chatIds.length) throw new Error('--chat <private chat id> is required (repeat for several people)');
    const sequence = v.sequence.split(',').map((s) => s.trim()) as PickupStage[];
    for (const s of sequence) if (!STAGES.includes(s)) throw new Error(`--sequence: unknown stage "${s}" (${STAGES.join(', ')})`);
    return { chatIds, sequence, delayMs: requireNumber(v.delay, 'delay') * 1000, who: v.who, listen: v.listen ? requireNumber(v.listen, 'listen') : null };
  },
  async ({ api, values, print, listenSignal }) => {
    const recipients = await resolveRecipients(api, values.chatIds);
    const sent = await sendCards(api, { chatIds: values.chatIds, html: loadWidgetHtml() }, recipients);
    print('widget size', sent.size);
    print('sent', sent.cards.map((c) => `${c.recipient.name}: chat ${c.chatId}, message ${c.messageId}`).join('; '));
    print('telegram returned', sent.echo);
    if (values.listen != null) {
      print(`listening ${values.listen}s for presses inside the card (widget_query)…`);
      await poll(api, {
        allowedUpdates: ['widget_query'],
        signal: listenSignal(values.listen),
        onUpdate: async (u) => {
          if (u.widget_query) print(await handleWidgetQuery(api, u.widget_query, sent, clockLabel()));
        },
      });
      print('done listening');
      return;
    }
    await runSequence(api, sent, values.sequence, { who: values.who, time: () => clockLabel(), sleep, delayMs: values.delayMs, print: (l) => print(l) });
  },
);
