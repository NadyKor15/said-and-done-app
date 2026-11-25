// The approved day (DAY-RU-v2) replayed on a fake clock against the in-memory Bot API:
// 9:30 tasks, 13:10 decision, 15:00 quiet mode, 15:05 pickup, 16:20 Mike on his way.
// `npm run demo:day` prints every lens frame in order; tests/day.e2e.test.ts runs the same.

import { SaidAndDone } from '../core/day.ts';
import type { DayConfig } from '../core/context.ts';
import { FakeClock, timeLabel } from '../core/clock.ts';
import { LensHub, type LensState } from '../core/lens-hub.ts';
import { layoutToText, type LensFrame } from '../core/lens.ts';
import { RulePlanner, type Planner } from '../core/planner.ts';
import { Roster, type PersonConfig } from '../core/roster.ts';
import { MemoryBotApi, type ShownMessage } from '../fake/memory-bot-api.ts';
import type { TgUser } from '../telegram.ts';
import { person, UpdateFactory } from './updates.ts';

export const DEMO_DATE = '2026-11-24';
export const DEMO_ZONE = 'America/New_York';
const ZONE_OFFSET = '-05:00';

export const OWNER = person(1001, 'Nadya');
export const TEAM_CHAT = -100_777;

const TEAM: Array<[number, string, string[]]> = [
  [2001, 'Oleg', ['Олег', 'Олегу']],
  [2002, 'Anya', ['Аня', 'Ане']],
  [2003, 'Max', []],
  [2004, 'Lena', []],
  [2005, 'Sam', []],
  [2006, 'Kate', []],
  [2007, 'Ivan', []],
  [2008, 'Dina', []],
  [2009, 'Paul', []],
  [2010, 'Vera', []],
];
const FAMILY: Array<[number, string, string[]]> = [
  [3001, 'Mike', ['Майк', 'Майку']],
  [3002, 'Grandma', ['Бабушка', 'Бабушке']],
  [3003, 'Nanny', ['Няня', 'Няне']],
];

export const USERS: Record<string, TgUser> = Object.fromEntries(
  [...TEAM, ...FAMILY].map(([id, name]) => [name, person(id, name)]),
);
export const CLIENT = person(4001, 'Sarah');

export function demoPeople(): PersonConfig[] {
  const row = (circle: 'team' | 'family') => ([id, name, aliases]: [number, string, string[]]): PersonConfig => ({
    key: name.toLowerCase(),
    name,
    circle,
    aliases,
    startCode: `${name.toLowerCase()}-${(id % 97).toString(36)}`,
  });
  return [...TEAM.map(row('team')), ...FAMILY.map(row('family'))];
}

export const DAYCARE = { name: 'Daycare', lat: 25.7743, lon: -80.1937, radiusM: 80 };

export const DEMO_KIDS = [{ name: 'Ronan', aliases: ['Ронан', 'Ронана'] }];

/** Names for the widget preview when the server runs without a config. */
export function demoPreviewNames(): { kid: string; place: string; family: string[] } {
  return { kid: DEMO_KIDS[0]!.name, place: DAYCARE.name, family: FAMILY.map(([, name]) => name) };
}

export function demoConfig(): DayConfig {
  return {
    owner: { telegramId: OWNER.id, name: OWNER.first_name },
    timeZone: DEMO_ZONE,
    teamChatId: TEAM_CHAT,
    familyChatId: null,
    daycare: DAYCARE,
    urgent: { people: [], words: ['urgent', 'срочно', 'asap', 'emergency'] },
    quietReply: "I'm in a meeting and will reply a bit later. If it's urgent, start your message with URGENT.",
    widgets: false,
    lostAfterMin: 5,
  };
}

export const PHRASE_930 =
  "Everyone: I'm at the clinic until 11, on Telegram. Main thing today: the shipment for Jane by 3 PM. " +
  "Oleg: call Jane yourself before 11. She is worried about the timeline, explain by voice why we're late and when it will be ready. " +
  'Anya: courier at 12:00, check the samples by hand and send photos to the client.';
export const OLEG_1310 = 'Jane will take the shipment on Dec 5 if we give her 5% off. What do I tell her?';
export const CLIENT_1501 = "Hi! Can we move tomorrow's call to 11?";
export const NANNY_1502 = 'URGENT: daycare closes today at 4:30, not 5:30.';

/** Metres south of the daycare as a point. */
export function southOf(metres: number): { lat: number; lon: number } {
  return { lat: DAYCARE.lat - metres / 111_195, lon: DAYCARE.lon };
}

export interface DemoFrame {
  time: string;
  frame: LensFrame;
  kind: string;
  lines: string[];
  tap: string | null;
}

export interface Demo {
  clock: FakeClock;
  api: MemoryBotApi;
  app: SaidAndDone;
  lens: LensHub;
  f: UpdateFactory;
  log: string[];
  at(hhmm: string): void;
  /** Newest message in `chatId` with a button whose data starts with `prefix`. */
  button(chatId: number, prefix: string): { chatId: number; messageId: number; data: string };
}

export function buildDemo(opts: { planner?: Planner; start?: string; later?: (ms: number, fn: () => void) => void } = {}): Demo {
  const clock = new FakeClock(`${DEMO_DATE}T${opts.start ?? '09:00'}:00${ZONE_OFFSET}`);
  const api = new MemoryBotApi(clock);
  const lens = new LensHub(clock);
  const log: string[] = [];
  const app = new SaidAndDone(
    { api, clock, planner: opts.planner ?? new RulePlanner(), roster: new Roster(demoPeople()), lens, config: demoConfig(), log: (l) => log.push(l), later: opts.later },
    { kids: DEMO_KIDS },
  );
  return {
    clock,
    api,
    app,
    lens,
    f: new UpdateFactory(clock),
    log,
    at: (hhmm) => clock.set(`${DEMO_DATE}T${hhmm}:00${ZONE_OFFSET}`),
    button(chatId, prefix) {
      const m: ShownMessage | undefined = api
        .chat(chatId)
        .reverse()
        .find((x) => x.data.some((d) => d.startsWith(prefix)));
      if (!m) throw new Error(`no button "${prefix}" in chat ${chatId}`);
      return { chatId: m.chatId, messageId: m.messageId, data: m.data.find((d) => d.startsWith(prefix))! };
    },
  };
}

export function frameOf(s: LensState, timeZone = DEMO_ZONE): DemoFrame {
  return { time: timeLabel(Date.parse(s.at), timeZone), frame: s.frame, kind: s.frame.kind, lines: layoutToText(s.layout), tap: s.tap };
}

export interface DemoResult {
  frames: DemoFrame[];
  demo: Demo;
}

export interface DemoHooks {
  /** What happens between frames (for printing). */
  onStep?: (time: string, line: string) => void;
  onFrame?: (frame: DemoFrame) => void;
}

/** Plays the whole day and returns every lens frame in order. */
export async function runDemoDay(hooks: DemoHooks = {}): Promise<DemoResult> {
  const demo = buildDemo({ start: '08:55' });
  const { app, f, api, lens, clock } = demo;
  const frames: DemoFrame[] = [];
  lens.subscribe((s) => {
    const frame = frameOf(s);
    frames.push(frame);
    hooks.onFrame?.(frame);
  });
  const step = (line: string) => hooks.onStep?.(timeLabel(clock.now(), DEMO_ZONE), line);
  const run = (u: Parameters<SaidAndDone['handleUpdate']>[0]) => app.handleUpdate(u);

  // 08:55 · everyone has opened the bot with their own link; her account is connected.
  for (const p of demoPeople()) await run(f.start(USERS[p.name]!, p.startCode));
  await run(f.businessConnection('bc-nadya', OWNER));
  step(`${demoPeople().length} people joined the bot with their links; business connection on`);

  // 9:30 · tasks
  demo.at('09:30');
  step('Nadya says the 9:30 phrase (tasks for the team, Oleg and Anya)');
  await run(f.text(OWNER, PHRASE_930));
  step('tap on the lens: send');
  await lens.act('click');
  demo.at('09:34');
  const ack = demo.button(TEAM_CHAT, 'as:ack');
  for (const name of ['Oleg', 'Max', 'Lena', 'Sam', 'Kate', 'Ivan', 'Dina', 'Paul']) await run(f.press(USERS[name]!, ack, ack.data));
  await run(f.press(USERS.Oleg!, ack, ack.data)); // a second press counts once
  const olegTask = demo.button(USERS.Oleg!.id, 'as:take');
  await run(f.press(USERS.Oleg!, olegTask, olegTask.data));
  step('8 of 10 pressed "Got it" (Oleg twice), Oleg pressed "I’ll take it"; Anya and Vera are silent');
  demo.at('09:41');
  step('tap on the lens: remind Anya');
  await lens.act('click');

  // 13:10 · decision
  demo.at('13:10');
  step('Oleg writes to Nadya (business message)');
  await run(f.businessMessage('bc-nadya', USERS.Oleg!, USERS.Oleg!.id, OLEG_1310));
  step('swipe down twice to "3%"');
  await lens.act('down');
  await lens.act('down');
  step('tap: send "3%" as Nadya');
  await lens.act('click');

  // 15:00 · quiet mode
  demo.at('15:00');
  step('Nadya: "Quiet mode until 4"');
  await run(f.text(OWNER, 'Quiet mode until 4'));
  demo.at('15:01');
  await run(f.businessMessage('bc-nadya', CLIENT, CLIENT.id, CLIENT_1501));
  step('a client writes → automatic reply as Nadya, nothing on the lens');
  demo.at('15:02');
  step('the nanny writes URGENT → breaks through');
  await run(f.businessMessage('bc-nadya', USERS.Nanny!, USERS.Nanny!.id, NANNY_1502));

  // 15:05 · who picks up Ronan
  demo.at('15:05');
  step('Nadya: "Who picks up Ronan at 4:30?"');
  await run(f.text(OWNER, 'Who picks up Ronan at 4:30?'));
  demo.at('15:06');
  const mikeCard = demo.button(USERS.Mike!.id, 'pk:take');
  const grandmaCard = demo.button(USERS.Grandma!.id, 'pk:take'); // her screen has not updated yet
  step('Mike presses "I’ll take it"');
  await run(f.press(USERS.Mike!, mikeCard, mikeCard.data));
  await run(f.press(USERS.Grandma!, grandmaCard, grandmaCard.data));
  step('Grandma pressed a second later → only she sees "Mike already took it"');
  demo.at('16:00');
  await app.tick();
  step('quiet mode ends at 4:00');

  // 16:20 · Mike is on his way
  demo.at('16:20');
  step('Mike shares live location, 2.8 km away');
  const p0 = southOf(2800);
  const live = f.liveStart(USERS.Mike!, p0.lat, p0.lon);
  const startedAt = Math.floor(clock.now() / 1000);
  await run(live.update);
  demo.at('16:23');
  step('Mike moves: 1.3 km');
  const p1 = southOf(1300);
  await run(f.liveMove(USERS.Mike!, live.messageId, p1.lat, p1.lon, startedAt));
  demo.at('16:26');
  step('Mike is at the daycare (40 m)');
  const p2 = southOf(40);
  await run(f.liveMove(USERS.Mike!, live.messageId, p2.lat, p2.lon, startedAt));
  step(`family sees: ${api.last(USERS.Grandma!.id)?.text.split('\n')[0] ?? '?'}`);
  return { frames, demo };
}
