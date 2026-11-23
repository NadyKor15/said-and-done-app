import { afterEach, describe, expect, it } from 'vitest';
import { botInviteLink, describeJoin, parseStart, startLink } from '../server/src/links.ts';
import { handleJoinUpdate, inviteLinks } from '../server/src/probes/invite.ts';
import { whoami } from '../server/src/probes/whoami.ts';
import type { TgMessage } from '../server/src/telegram.ts';
import { FakeBotApi, update, user } from './fake-bot-api.ts';

let fake: FakeBotApi;
afterEach(async () => fake?.stop());

const privateMsg = (fields: Partial<TgMessage>): TgMessage => ({ message_id: 1, date: 1, chat: { id: 55, type: 'private' }, from: user(55, 'Nanny'), ...fields });

describe('links', () => {
  it('botinvite and start links', () => {
    expect(botInviteLink('@SaidDoneBot')).toBe('https://t.me/botinvite/SaidDoneBot');
    expect(startLink('SaidDoneBot', 'family_1')).toBe('https://t.me/SaidDoneBot?start=family_1');
    expect(() => startLink('SaidDoneBot', 'has space')).toThrow(/start payload/);
    expect(() => startLink('SaidDoneBot', 'x'.repeat(65))).toThrow(/start payload/);
    expect(() => botInviteLink('no')).toThrow(/username/);
  });

  it('parses /start with and without payload and bot mention', () => {
    expect(parseStart('/start family')).toBe('family');
    expect(parseStart('/start')).toBe('');
    expect(parseStart('/start@SaidDoneBot abc', 'SaidDoneBot')).toBe('abc');
    expect(parseStart('/start@OtherBot abc', 'SaidDoneBot')).toBeNull();
    expect(parseStart('hello')).toBeNull();
    expect(parseStart('/started')).toBeNull();
  });

  it('a botinvite service message carries the inviter (WriteAccessAllowed.inviter)', () => {
    const ev = describeJoin(privateMsg({ write_access_allowed: { inviter: user(1, 'Nadya') } }));
    expect(ev).toMatchObject({ kind: 'botinvite', inviter: { first_name: 'Nadya' }, chatId: 55 });
    const other = describeJoin(privateMsg({ write_access_allowed: { from_attachment_menu: true } }));
    expect(other).toMatchObject({ kind: 'write_access', via: 'attachment_menu' });
  });
});

describe('probe whoami / invite', () => {
  it('whoami reads BotFullInfo (getMe since 10.5) and builds links', async () => {
    fake = new FakeBotApi();
    const res = await whoami(await fake.api());
    expect(res).toMatchObject({ username: 'SaidDoneBot', can_connect_to_business: true, links: { botinvite: 'https://t.me/botinvite/SaidDoneBot' } });
    expect(res.fields).toContain('has_topic_sidebar');
  });

  it('invite prints both links', async () => {
    fake = new FakeBotApi();
    const res = await inviteLinks(await fake.api(), 'family');
    expect(res).toMatchObject({ botinvite: 'https://t.me/botinvite/SaidDoneBot', start: 'https://t.me/SaidDoneBot?start=family' });
  });

  it('greets a person who arrived by botinvite or /start, only when asked', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    const invited = update(1, { message: privateMsg({ write_access_allowed: { inviter: user(1, 'Nadya') } }) });
    expect(await handleJoinUpdate(api, invited, 'SaidDoneBot', false)).toBe('botinvite: Nanny (55) invited by Nadya (1) in chat 55');
    expect(fake.callsOf('sendMessage')).toHaveLength(0);

    const started = update(2, { message: privateMsg({ text: '/start family' }) });
    const line = await handleJoinUpdate(api, started, 'SaidDoneBot', true);
    expect(line).toMatch(/^start: Nanny \(55\) payload "family" in chat 55 → greeted/);
    expect(fake.callsOf('sendMessage')[0]!.params).toMatchObject({ chat_id: 55, text: expect.stringContaining('Said & Done') });
  });

  it('ignores ordinary and group messages', async () => {
    fake = new FakeBotApi();
    const api = await fake.api();
    expect(await handleJoinUpdate(api, update(1, { message: privateMsg({ text: 'hi' }) }), 'SaidDoneBot', true)).toBeNull();
    const group = update(2, { message: { ...privateMsg({ text: '/start x' }), chat: { id: -5, type: 'group' } } });
    expect(await handleJoinUpdate(api, group, 'SaidDoneBot', true)).toBeNull();
    expect(fake.callsOf('sendMessage')).toHaveLength(0);
  });
});
