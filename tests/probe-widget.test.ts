import { afterEach, describe, expect, it } from 'vitest';
import { loadWidgetHtml } from '../server/src/widget-html.ts';
import { handleWidgetQuery, resolveRecipients, runSequence, sendCards, syncCards, LOCATION_HINT } from '../server/src/probes/widget.ts';
import type { TgWidgetQuery } from '../server/src/telegram.ts';
import { FakeBotApi, user } from './fake-bot-api.ts';

let fake: FakeBotApi;
afterEach(async () => fake?.stop());

const html = loadWidgetHtml();
const time = () => '3:05 PM';

async function setup() {
  fake = new FakeBotApi();
  fake.chats.set(11, { type: 'private', first_name: 'Grandma' });
  fake.chats.set(12, { type: 'private', first_name: 'Mike' });
  fake.chats.set(13, { type: 'private', first_name: 'Nanny' });
  const api = await fake.api();
  const recipients = await resolveRecipients(api, [11, 12, 13]);
  const sent = await sendCards(api, { chatIds: [11, 12, 13], html, time }, recipients);
  return { api, sent };
}

const query = (id: string, from: number, name: string, data: string, chat = from): TgWidgetQuery => ({
  id,
  from: user(from, name),
  chat: { id: chat, type: 'private' },
  message_id: 1,
  chat_instance: 'ci',
  type: { type: 'data' },
  data,
});

const lastStateOf = (chatId: number) => {
  const edits = fake.callsOf('editMessageWidgetData').filter((c) => c.params.chat_id === chatId);
  return JSON.parse(edits[edits.length - 1]!.params.chat_data);
};

describe('probe widget', () => {
  it('sends one widget per private chat with the open state and allow_queries', async () => {
    const { sent } = await setup();
    const sends = fake.callsOf('sendWidget');
    expect(sends).toHaveLength(3);
    for (const s of sends) {
      expect(s.params.html).toBe(html);
      expect(s.params.allow_queries).toBe(true);
    }
    const grandma = JSON.parse(sends[0]!.params.chat_data);
    expect(grandma).toMatchObject({ st: 'open', kid: 'Ronan', at: '4:30', place: 'Daycare', also: 'Also sent to Mike and Nanny', t: '3:05 PM' });
    expect(sent.echo).toMatchObject({ has_widget: true, widget: { html_bytes: Buffer.byteLength(html) } });
    expect(JSON.stringify(sent.echo)).not.toContain('<script>');
  });

  it('refuses a group: widgets go only to private chats in production', async () => {
    fake = new FakeBotApi();
    fake.chats.set(-100, { type: 'supergroup', title: 'Team' });
    const api = await fake.api();
    await expect(resolveRecipients(api, [-100])).rejects.toThrow(/only in private chats/);
  });

  it('auto sequence: open → "Mike is picking up Ronan" on every card', async () => {
    const { api, sent } = await setup();
    const lines: string[] = [];
    await runSequence(api, sent, ['open', 'taken'], { who: 'Mike', time, sleep: async () => {}, delayMs: 0, print: (l) => lines.push(l) });
    expect(fake.callsOf('editMessageWidgetData')).toHaveLength(3);
    const g = lastStateOf(11);
    expect(g).toMatchObject({ st: 'taken', who: 'Mike', whoId: 12, also: 'Grandma · Nanny · Mike see the same' });
    expect(lastStateOf(12)).toMatchObject({ st: 'taken', whoId: 12, also: 'Also sent to Grandma and Nanny' });
    expect(lines[0]).toMatch(/^taken: Grandma: updated/);
  });

  it('auto sequence with a name nobody has: a stand-in taker, never "You’re picking up"', async () => {
    const { api, sent } = await setup();
    await runSequence(api, sent, ['taken'], { who: 'Oleg', time, sleep: async () => {}, delayMs: 0, print: () => {} });
    expect(lastStateOf(12)).toMatchObject({ who: 'Oleg', whoId: -1, also: 'Grandma · Mike · Nanny · Oleg see the same' });
  });

  it('auto sequence can go on to live and done', async () => {
    const { api, sent } = await setup();
    await runSequence(api, sent, ['open', 'taken', 'live', 'done'], { who: 'Mike', time, sleep: async () => {}, delayMs: 0, print: () => {} });
    expect(fake.callsOf('editMessageWidgetData')).toHaveLength(9);
    expect(lastStateOf(13)).toMatchObject({ st: 'done', eta: 0, prog: 1, t: 'live · 3:05 PM' });
  });

  it('first press wins: answer ok, every card changes; the second presser learns who', async () => {
    const { api, sent } = await setup();
    const first = await handleWidgetQuery(api, query('q1', 12, 'Mike', 'take'), sent, '3:06 PM');
    expect(first).toMatch(/take by Mike: first/);
    expect(fake.callsOf('answerWidgetQuery')[0]!.params).toEqual({ widget_query_id: 'q1', data: 'ok' });
    expect(lastStateOf(12)).toMatchObject({ st: 'taken', who: 'Mike', whoId: 12, also: 'Also sent to Grandma and Nanny' });
    expect(lastStateOf(11)).toMatchObject({ st: 'taken', who: 'Mike', also: 'Grandma · Nanny · Mike see the same' });

    const second = await handleWidgetQuery(api, query('q2', 13, 'Nanny', 'take'), sent, '3:07 PM');
    expect(second).toMatch(/already taken by Mike/);
    expect(fake.callsOf('answerWidgetQuery')[1]!.params).toEqual({ widget_query_id: 'q2', data: 'taken:Mike' });
    expect(fake.callsOf('editMessageWidgetData')).toHaveLength(3); // no new edits
  });

  it('the taker pressing again just gets ok', async () => {
    const { api, sent } = await setup();
    await handleWidgetQuery(api, query('q1', 12, 'Mike', 'take'), sent, '3:06 PM');
    await handleWidgetQuery(api, query('q2', 12, 'Mike', 'take'), sent, '3:06 PM');
    expect(fake.callsOf('answerWidgetQuery')[1]!.params.data).toBe('ok');
  });

  it('"loc" answers with the live-location hint; unknown data is answered too', async () => {
    const { api, sent } = await setup();
    await handleWidgetQuery(api, query('q1', 12, 'Mike', 'loc'), sent, '3:06 PM');
    await handleWidgetQuery(api, query('q2', 12, 'Mike', 'zzz'), sent, '3:06 PM');
    const answers = fake.callsOf('answerWidgetQuery').map((c) => c.params.data);
    expect(answers).toEqual([`hint:${LOCATION_HINT}`, 'error:unknown request']);
  });

  it('"message is not modified" counts as done, other errors surface', async () => {
    const { api, sent } = await setup();
    sent.board.take({ userId: 12, name: 'Mike' });
    fake.fail('editMessageWidgetData', 400, 'Bad Request: message is not modified');
    expect(await syncCards(api, sent.board, sent.cards, '3:06 PM')).toEqual(['Grandma: unchanged', 'Mike: updated', 'Nanny: updated']);
    fake.fail('editMessageWidgetData', 400, 'Bad Request: WIDGET_DATA_INVALID');
    await expect(syncCards(api, sent.board, sent.cards, '3:06 PM')).rejects.toThrow(/WIDGET_DATA_INVALID/);
  });
});
