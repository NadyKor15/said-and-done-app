# Said & Done

[![tests](https://github.com/NadyKor15/said-and-done-app/actions/workflows/tests.yml/badge.svg?branch=sdcode)](https://github.com/NadyKor15/said-and-done-app/actions/workflows/tests.yml)

**26 Nov: all five moments of the day ran live on two real Telegram accounts · 25 Nov, in the Even Hub simulator: 4.2 s from the end of a voice recording to the preview in chat · 279 tests pass offline.**

![Say one phrase; the lens shows who gets what; one tap; the group gets one message with a "Got it" button](docs/media/demo.gif)

▶ [Video (3:00)](https://youtu.be/lLxN8MknGc4) · 🕹 [Try it in your browser](https://saiddone.retailbox-automation.com) (no account, no Telegram, no glasses)

Built for "Heads Up: Even Realities" (Telegram track).

## For judges in 60 seconds

- **What it is.** She says one phrase to the glasses, and her family and team each get their own task in Telegram. The lens shows one line, such as "Team: 1 of 2 got it · Oleg took the call · Anya: silent", and one tap answers or sends a reminder.
- **What you see in the video.** Real screens of two phones on 26 Nov: Mike taps **I'll take it** first, and Grandma's card changes to "Mike is picking up Ronan ✓". On the lens, frames from the live server that day: the team summary and the countdown of a real drive, "Mike to Daycare · 4 min" → "1 min" → "Ronan is with Mike ✓". On 25 Nov, the glasses app in the Even Hub simulator listens to a phrase and hands it to the live bot. From 1:58 the video compares Said & Done with Even AI, then shows the three connect steps (2:02–2:13): Telegram Business → Chatbots, a family member's **Start**, the glasses app.
- **How it differs from Even AI.** Even AI, the assistant built into the glasses, answers her questions and controls the glasses' own features; Said & Done turns one phrase of hers into a task for each person in Telegram and shows on the lens who took what.
- **Live proof.** On 26 Nov all five moments of the day ran on two phones with real Telegram accounts, including a real drive with live location (she sent the phrases as Telegram voice notes, not through the glasses mic, and a script sent the lens taps to the server). On 25 Nov the glasses app ran in the Even Hub simulator 0.9.5 against the live bot: 4.2 s from the end of the recording to the preview in her chat with the bot. 279 tests pass with no network, and on 23 Nov the tests caught all 6 deliberate breaks of the bot's core logic. Details: [What ran live](#what-ran-live-2526-nov-2026).
- **Read and write.** She reads one line on the lens. She writes with one phrase and one tap. She replies in her own name with a swipe and a tap, through Telegram Business.
- **R1 ring: supported in code.** Ring taps, swipes, long press (voice) and double tap (exit), SDK events with source RING, trigger the same actions as the glasses touchpad; covered by tests (`tests/ring-input.test.ts`), and the server logs the source of each tap and swipe.
- **Try it without glasses.** https://saiddone.retailbox-automation.com runs the bot's own core in your browser: you play the day with the touchpad buttons (Tap, Swipe) or "Do it for me"; the phrases are preset, Telegram is simulated, no account. Or locally: `npm install && (cd glasses && npm install) && npm test && npm run demo:day` runs the whole day on a test clock, with no token and no glasses, and prints every lens frame in the terminal. Only the install needs the network.

## Connect in 3 steps

1. **She connects the bot to her account.** Telegram → Settings → Telegram Business → Chatbots → add the bot and allow it to reply to messages. This gives replies in her name and quiet mode. Connected live on 23 Nov (`probe:business`); since [Bot API 10.0](https://core.telegram.org/bots/api-changelog#may-8-2026) (8 May 2026) no Telegram Premium is needed. Set `businessChats` in the config so that the bot acts as her only in the chats she lists.
2. **Family and colleagues tap Start.** She adds the bot to the work group and sends each person their own link, `https://t.me/<bot>?start=<code>` (`people[].startCode` in the config); they open it and tap **Start**. There's nothing to install.
3. **The glasses app.** It runs in the Even Hub simulator 0.9.5. To put it on G2, sideload it from the Even app's developer mode: run its dev server and scan its QR code (`npx evenhub qr`); see [Glasses](#glasses). It needs no Even Hub store listing. What is not checked on G2 yet: [Not checked yet](#not-checked-yet).

The bot itself runs with `npm run server -- --config said-and-done.config.json` (see [Run it](#run-it)).

## The pain

She is a mom of two toddlers, and her company makes kids' clothes. Her hands are always full, but work and family run through Telegram. One errand means writing to several people, then checking who saw it, who took it and who stayed silent.

## How Said & Done solves it

She says one phrase to her Even G2 glasses. Each person in Telegram gets their part of the errand, the lens shows only the answer, and one tap acts on it.

The group gets one message with a **Got it** button and a count. Each named person gets a private task with **I'll take it**. Family members join with a personal link and **Start**; there is nothing to install.

## Check each claim

| Claim | Where to look | What you will see |
|---|---|---|
| It ran live with real Telegram accounts on 26 Nov | [What ran live](#what-ran-live-2526-nov-2026) | Voice notes, the group message and private tasks, a reply sent as her, quiet mode, the pickup and a real drive |
| The same code runs the whole day on a fake clock | `npm run demo:day` | 23 lens frames; the last is "Ronan is with Mike ✓" |
| Logged lens frames are checked against this repository's layout code | `npm run replay:lens -- examples/lens-journal.sample.jsonl --step 0` | Replays a made-up sample journal and compares each frame with `layoutFrame`; exit code 1 if one differs |
| The tests pass, offline after `npm install` | `npm install && npm test` | 29 files, 279 passed, 6 opt-in live tests skipped |
| It won't reply as her to a message older than 24 h | `server/src/core/business.ts` (`REPLY_WINDOW_MS`), `tests/core-decision-quiet.test.ts`; video 2:39–2:46 | "Can't reply as you · Sam wrote over 24 h ago" |
| The video | [youtu.be/lLxN8MknGc4](https://youtu.be/lLxN8MknGc4) | 3:00; a corner caption marks each lens clip as live, replay, code demo or replica |

## Gallery

| | |
|---|---|
| ![Listening on the lens](docs/media/01-live-listening.png)<br>**Live, 25 Nov.** The glasses app runs in the Even Hub simulator, connected to the live bot, and records a phrase spoken by a synthetic voice. | ![Decision on the lens](docs/media/02-lens-decision.png)<br>**Decision.** Three replies; a swipe picks one and a tap sends it as her. Code demo, 27 Nov; the same lens text ran live on 26 Nov. |
| ![Pickup on two phones](docs/media/03-phones-pickup.png)<br>**Pickup, 26 Nov.** Mike tapped first, and Grandma's card changed to "Mike is picking up Ronan ✓". Screen recordings. | ![Arrival on the lens and in Telegram](docs/media/04-lens-arrival.png)<br>**Arrival.** "Ronan is with Mike ✓ · 4 min → arrived · Grandma sees the same". Replay of frames logged on 26 Nov. |
| ![24 h rule on the lens](docs/media/05-lens-24h.png)<br>**24 h rule.** Sam wrote more than 24 h ago, so the bot won't reply as her. Code demo, 27 Nov. | ![Code frame from the video](docs/media/06-code-d404dbc.png)<br>**The code in the video** is commit `d404dbc` of this repository: `server/src/core/moments/assign.ts`, lines 121–133. |

## This repository

This branch, `sdcode`, is the default branch. It holds the code shown in the demo video. The code shown at 2:15 in the video (`assign.ts`) is from commit [`d404dbc`](https://github.com/NadyKor15/said-and-done-app/commit/d404dbc). The live run on 26 Nov used `41677b3`, and from 19:20 UTC it also ran the pickup-time fix that went into `d34aa31`.

> **About commit ids.** This repository is a public copy of a private working repository. Before publication, its history was rewritten to remove internal configuration identifiers, so every commit here has a different id from the private one. The ids in this README are the ones in this repository. The code frame at 2:15 in the video shows `said-and-done-app / server/src/core/moments/assign.ts · d404dbc`; that commit is [`d404dbc`](https://github.com/NadyKor15/said-and-done-app/commit/d404dbc) in this repository.

Quick start: `npm install && (cd glasses && npm install)` needs the network once; after that, `npm test && npm run demo:day` run without network and without a token.

## Branches

| Branch | What it is |
|---|---|
| `day1-probes` | 23 Nov: repository skeleton and the day-1 probes of the Telegram features the product depends on (`getMe`, inline buttons and the business connection worked live that day; Telegram refused the widget probe with 400). Kept as it was on 23 Nov. |
| `day2-core` | 23 Nov: the core of all five moments of the day, with tests, a fake Bot API and the glasses app. Kept as it was on 23 Nov. Parts of it ran live that evening with a test group and one helper (tasks to the group, the pickup, live location); the arrival did not. The child in its demo is called Ronan. |
| `sdcode` (default) | 25–27 Nov: names come from the config; "Sent ✓" when one person gets a task; voice from the glasses mic; English speech recognition (Groq); a log line for each message sent or edited; a name without a comma ("Oleg call Jane") is understood as an address; pickup times written "4.30", "4 30" or "four thirty" are understood; the child is Ronan everywhere; "Grandma sees the same" for one person. This code ran live on 25–26 Nov and is what the video shows. 29 Nov: the R1 ring in code (same actions as the touchpad, source in the log) and this README's top. |

## What ran live (25–26 Nov 2026)

- **25 Nov: the Even Hub simulator 0.9.5 and the live bot (@SaidDoneBot).** The glasses app in the simulator was connected to the bot running from `sdcode` at `d404dbc`. A long press, sent through the simulator's automation API, started recording. The simulator's mic input (`--aid`) was a virtual audio device, and the phrase was a synthetic English voice ("Everyone: the shipment for Jane goes out at three."), not her own voice. The lens showed "Listening… · recording · N s", then "Heard ✓", then "Ready to send · Team chat · tap: send", and the preview reached her chat with the bot. From release to the preview: 4.2 s; on-device speech recognition took 3.9 s of that (the server log shows 4.3 s from the end of the phrase to the moment). Calls to `/lens/audio` and `/lens/state` without the key got 401. No other person was connected, and nothing was sent to the group.
- **26 Nov, real Telegram accounts on two phones.** One account was hers: she was the owner and also played Anya (or Grandma). A second account played Oleg, the nanny and Mike, one role at a time. She sent each phrase as a Telegram voice note, and Groq turned it into text (English, cloud). Lens taps and swipes were sent by a script to `POST /lens/tap`, the same endpoint the glasses app uses. The glasses app was not running that day; the lens frames were only logged. Live on that day:
  - one person ("Oleg, call Jane about the shipment") → "Sent ✓ · Oleg" on the lens, his private task, **I'll take it**;
  - the team: one group message with **Got it** and a count, private tasks for Oleg and Anya, "Anya: silent", one tap → a reminder to Anya only;
  - the decision: Oleg wrote to her personal chat, the lens showed three replies, a swipe to 3% and a tap sent the reply **as her** through Telegram Business chat automation (in the Bot API, a "business connection");
  - quiet mode until 4:00 PM: an automatic reply as her, and the nanny's urgent message broke through;
  - "Who picks up Ronan at 4:30?": Mike and Grandma (the family members who had joined) got the card, Mike pressed first, every card changed;
  - Mike joined with his `?start=` link and **Start**; he shared live location on a real drive, the lens counted down from "Mike to Daycare · 4 min" to "1 min" and ended with "Ronan is with Mike ✓".
- **Lens clips in the video.** On 26 Nov the server's lens frames were logged from `/lens/stream` with their times. On 27 Nov a replay script fed the logged frames to this branch's `LensHub`, and the glasses app showed them in the Even Hub simulator 0.9.5. The script is [`tools/replay-lens-journal.ts`](tools/replay-lens-journal.ts): it checks each logged layout against today's `layoutFrame` and serves the frames through the same `/lens/*` handler as the bot. The logs of 26 Nov stay private; [`examples/lens-journal.sample.jsonl`](examples/lens-journal.sample.jsonl) is a made-up journal in the same format (`npm run replay:lens -- examples/lens-journal.sample.jsonl`; add `--serve` for the glasses app, test: `tests/replay-lens-journal.test.ts`). The layout code of `d34aa31` gave the same layout, byte for byte, for 356 of 356 frames; since then `dd99cbb` changed one word on the arrival frame ("Grandma see" → "Grandma sees"). The replays are: the send to one person ("Sent ✓ · Oleg"), the team's "Ready to send", the team summary and the reminder to Anya, quiet mode with the nanny's urgent message, the pickup, Mike's drive and the arrival. Some replayed clips are sped up (the drive about 17 times). Four lens clips are not replays: they ran this branch's code on 27 Nov with a fake clock and an in-memory Bot API (taps and swipes, where there are any, come from the simulator). They are the idle screen, the team send ("Ready to send" → "Team: 0 of 2 got it"), the decision (three replies → "Replied to Oleg ✓") and the reply blocked after 24 h (for Sam, a name from the demo day). The team send and the decision also ran live on 26 Nov with the same lens texts. The 24 h block never ran live.
- **Other shots.** The phone screens are screen recordings from 26 Nov (cropped; message times are hidden). The "Listening…" shot and the server-log shots are from 25 Nov, with a synthetic phrase (see above); the UTC times in the server log are log times, not message times. Scenes with people and the R1 ring are AI-generated dramatizations. Her chat at the end of the day is a copy rebuilt from the bot's messages, not a screen recording. The narration is a synthetic voice (a clone of the author's voice). The narration says the simulator is "showing frames from our live server": the shot under that line is from 25 Nov, when the simulator was connected to the live bot. Captions in the corner of the video mark each lens clip: "live · Nov 25" for the simulator connected to the live bot ("live · Nov 25 · synthetic voice, different phrase" on the full-screen clips where the voice and the phrase differ from the narration; the small simulator inset at 0:30 and 1:27 shows only "live · Nov 25"), "replay · Nov 26" for the logged frames of 26 Nov, "code demo · Nov 27" for the code runs of 27 Nov, and "replica" for her rebuilt chat. The drawn scenes are marked "Dramatization"; the ring scenes say "ring = glasses touchpad: swipe to choose, tap to send", and in code the R1 ring gives the same actions as the touchpad (see the status table). The startup log under the narration's "Even's official simulator" (17:50Z) is later than the audio log (17:48Z) because the bot was restarted after that recording; both are from 25 Nov.
- On the lens, "✓" is drawn as "√" (see "Plan → as it turned out", item 3).

## How it works

A mom of two toddlers whose company makes kids' clothes: one day, five moments. She speaks (or types) to the bot; people get their part in Telegram; the lens shows one thing and a tap acts.

| Time | Moment | What happens | Code |
|---|---|---|---|
| 9:30 | Tasks | Her phrase is split into one message for the work group and personal tasks. She sees a preview and confirms (Telegram button or a tap). The group gets the message with **Got it** and a live count; each named person gets their task in a private chat with **I'll take it**. Lens: "Team: 8 of 10 got it · Oleg took the call · Anya: silent". A tap reminds whoever is silent. | `server/src/core/moments/assign.ts` |
| 13:10 | Decision | Oleg writes to her personal account. The planner prepares a summary and three replies. Lens: "Oleg is waiting · Jane: ship Dec 5 if 5% off · Yes No 3%". A swipe moves the choice, a tap sends it **as her** through the business connection, only within 24 h of his message. Otherwise she sees why. | `moments/decision.ts`, `core/business.ts` |
| 15:00 | Quiet mode | "Quiet mode until 4". Anyone who writes gets one automatic reply as her (once per chat) and nothing reaches the lens. Urgent messages break through (a list of people and words, then `Planner.isUrgent`): "quiet mode · Nanny: URGENT · Daycare closes today at 4:30". It ends at that time. | `moments/quiet.ts` |
| 15:05 | Who picks up Ronan | "Who picks up Ronan at 4:30?". Mike, Grandma and the nanny each get "Ronan at 4:30 – no one to pick up" with **I'll take it** in their private chat with the bot (and in a family group, if one is set). The first press wins, every card changes, the presser gets an ephemeral reply, a later presser gets "Mike already took it". Lens: "Mike is picking up Ronan ✓". | `moments/pickup.ts` |
| 16:20 | Mike on his way | Mike shares live location with the bot. Lens: "Mike to Daycare · 6 min" with a route bar. The family's cards show the same. Inside the radius: "Ronan is with Mike ✓ · ━━━ 6 min → arrived · Grandma and Nanny see the same" (one person: "Grandma sees the same"). If no location update arrives for 5 minutes, or he stops sharing, the lens says "location lost". | `moments/approach.ts` |

The lens texts in this table come from the demo day on a fake clock (`npm run demo:day`: a team of 10, a drive that starts at 6 min, Grandma and the nanny in the family). The video shows the live run of 26 Nov with a team of two and a shorter drive, so there the lens says "Team: 1 of 2 got it", "Mike to Daycare · 4 min" → "1 min" and "Grandma sees the same".

Around them:

- `server/src/core/day.ts` sends every Telegram update to its moment. Her own words choose the moment: "quiet …" turns on quiet mode, "who picks up …" starts the pickup, anything else becomes tasks. It also handles joining (`/start <code>`, botinvite from her) and handles each `update_id` once. The bot works only with the people in her config: someone else who presses **Start** without her personal link gets one line, `Hi! Ask <owner name> for your personal link to join.`, and other messages from strangers are ignored.
- `server/src/core/planner.ts` defines the `Planner` interface (`splitAssignments`, `proposeReplies`, `isUrgent`) with these implementations:
  - `RulePlanner`: deterministic, used by tests and the offline demo.
  - `LlmPlanner`: any provider behind one `complete()` call; its output is checked and rejected if malformed.
  - `FallbackPlanner`: uses the rules when the model fails and logs the method name only.
  - `ConsentPlanner`: another person's message goes to a model only if that person agreed (`llmConsent`).

  No model is selected and no key is configured here.
- `server/src/core/lens.ts` turns frames into layouts. The six frames are word for word from our approved lens mock of 23 Nov (one HTML page with the six frames on the 576 × 288 canvas, not in this repo), at its pixel positions. `checkLayout` enforces the G2 limits. `lens-hub.ts` holds the current frame: a moment that shows a frame also gets the taps.
- `server/src/http.ts` serves the glasses: `GET /lens/state`, `GET /lens/stream` (Server-Sent Events), `POST /lens/tap` `{"action":"click"|"up"|"down", "source":"glasses_r"|"ring"|"glasses_l"|"unspecified"}` (the server logs `lens tap: <action> (source <source>)`) and `POST /lens/audio` (her voice from the glasses mic, below). `/lens/*` answers only loopback and tailnet peers (127/8, ::1, 100.64/10, fd7a:115c:a1e0::/48); with `--lens-key` every call needs the key, and `/lens/audio` always does.
- **Voice from the glasses** (`server/src/lens-audio.ts`, `glasses/src/main.ts`): long press on the glasses = push to talk (release sends); on the idle frame a tap starts and the next tap sends. The app opens the mic with `bridge.audioControl(true, AudioInputSource.Glasses)`, collects `audioEvent.audioPcm` (16 kHz mono s16le, 100 ms per event) and posts it in ~0.5 s chunks: `POST /lens/audio?session=<id>&seq=<n>[&end=1][&via=hold|tap]`. The lens shows "Listening… · recording · N s" over the current frame (taps go nowhere meanwhile), then "Heard ✓". The last chunk goes to speech to text (next item) through a temp WAV that is deleted right after, and the text goes to the same `say` as typed words and Telegram voice notes. If nothing comes of it (too short, nothing recognized, recognizer error, no end within 10 s), the covered frame and its taps come back. At most 30 s per phrase. Log: `audio from glasses: N chunks, N events, X s → text N chars → <moment> (stt X s, end → moment X s)`, never the words.
- **Speech to text by language** (`server/src/stt-groq.ts`), config `sttLanguage`, for both Telegram voice notes and the glasses mic: `auto` (default) and `ru` → `stt-local` (parakeet, on the Mac that runs the bot, as before); `en` → Groq `whisper-large-v3` with `language=en`, a **cloud** call: her audio leaves the Mac. The on-device model picks the language by itself and writes her accented English in Cyrillic letters, so English goes to a different engine. Each phrase sent to Groq logs `stt: groq(en) cloud` (never the words). The Groq key comes from `SAID_DONE_GROQ_KEY` or the vault (see "Secrets") and is kept in memory only. Optional `sttEnglish: {engine: "local-then-groq", localModel, localRevision}` reads English first on the Mac with parakeet v2 (English only, `mlx-community/parakeet-tdt-0.6b-v2` pinned to a commit, from the local cache, offline, one CLI process per phrase; `stt: parakeet-v2(en) local`), and Groq only if it fails, times out or hears nothing. Default `engine: "groq"`: on her accented phrase v2 made 2 word errors of 15, one of them the addressee's name ("Oleg" → "Alyaq"), so nobody got a personal task (2026-11-26). Since then the planner reads address forms without commas at a phrase or sentence start, for roster names and before an errand verb only ("Oleg call Jane", "Tell Anya print…", and "called"/"sent", which speech to text writes for "call"/"send"); "Oleg took the call" or "Oleg is waiting" stay as they are. `sttEnglish.nameSnap` (default `false`) also snaps a misheard roster name in the local v2 text (`server/src/name-snap.ts`: same sound key, not an ordinary word or a known proper name, exactly one candidate). On 15 phrases of hers (12 addressees): v2 7/12, v2 + snapping 11/12, Groq 11/12, Groq + snapping 12/12, no task ever given to someone not named.
- Names in what the bot writes come from the config: `people[].name` and `kids[].name` (her `/start` hint, the family welcome, the pickup texts, the widget preview). Renaming someone is a config change only; keep the `key`. A config without `kids[]` still works; the texts then name no kid.
- One person, no group ("Oleg, call Jane…"): after the send the lens shows "Sent ✓ · Oleg" for 2.5 s (a tap skips it), then the usual summary.
- Log lines for the tech part, counted from what really happened: `assign: round N send K → work group | <key> (private), msg <id>` and `assign: round N: K sends`; `pickup: round N edit K → <key> card | family group card | her status, msg <id>` and `pickup: round N: K edits`.
- `server/src/main.ts` runs one long-polling loop for `message`, `edited_message`, `callback_query`, `business_connection`, `business_message`, `edited_business_message` and `deleted_business_messages` (plus `widget_query` when widgets are on), with a 30-second clock tick. Logs carry ids, update types and text lengths, never the text.
- `glasses/` is the Even Hub app. It draws the server's layout with SDK containers and sends taps and swipes back.
  - Containers are created once, rebuilt when the set of containers changes, and otherwise only changed texts and images are updated.
  - Images are raw Gray8: the mock's pixel icons, the 9:30 blocks, and the three reply options.

### Run it

```bash
npm install && (cd glasses && npm install)   # local only, nothing global
npm test                                      # all tests, no network
npm run typecheck && (cd glasses && npm run build)
npm run demo:day                              # the whole day on a fake clock, prints every lens frame
npm run replay:lens -- examples/lens-journal.sample.jsonl [--speed 17] [--serve]
                                              # replays a logged lens journal through LensHub
npm run server -- --demo                      # lens server cycling through the demo frames (for the glasses app)
npm run server -- --config said-and-done.config.json   # the bot (token: SAID_DONE_BOT_TOKEN, see "Secrets")
npm run server -- --config said-and-done.config.json --stt local --lens-key --audio --host <tailnet ip>
                                              # + voice from the glasses; lens key: SAID_DONE_LENS_KEY
(cd glasses && VITE_SERVER_URL=http://<host>:8787 VITE_LENS_KEY=<the same lens key, never in a file> npm run build)
npm run sim:shots                             # glasses app in the Even Hub simulator, 8 screenshots (macOS arm64)
```

`said-and-done.config.json` (not in git, it holds real Telegram ids) has the shape of `said-and-done.example.json`: the owner, time zone, work group, daycare point, urgent people and words, the quiet-mode reply, the people with their `?start=` codes, `businessChats` (the private chats where the bot may act as her; without the key, every chat the business connection covers, so set it), and `widgets` (default `false`).

`npm run demo:day` ends like this (frames 21–23 of 23):

```
┌── 4:20 PM · approach ────────────
│ <car> Mike to Daycare · 6 min
│ ──────────────
└──────────────────────────────────  #21
┌── 4:23 PM · approach ────────────
│ <car> Mike to Daycare · 3 min
│ ━━━━━━━───────
└──────────────────────────────────  #22
┌── 4:26 PM · arrived ─────────────
│ <car> Ronan is with Mike ✓
│ ━━━━━━━━━━━━━━ 6 min → arrived
│ Grandma and Nanny see the same
└──────────────────────────────────  #23
```

Simulator screenshots of the frames: `docs/simulator-2026-11-23/`.

## Status: what works and how we know

| Function | Confirmed by | Status |
|---|---|---|
| 9:30 phrase → group message + personal tasks (EN and RU phrase) | `tests/core-planner.test.ts`, `core-assign.test.ts`; live 23 Nov (RU text), 26 Nov (EN voice) | ✅ tests · ✅ live |
| Preview to her, Send / Cancel, only she can send, only once; send by a lens tap | `core-assign.test.ts`; live 26 Nov (tap through `POST /lens/tap`) | ✅ tests · ✅ live |
| "Got it" count by the team list (a second press counts once, people outside the list are not counted) | `core-assign.test.ts`, mutation 1; live 26 Nov (0 → 1 of 2) | ✅ tests · ✅ live |
| "I'll take it" (only the addressee), "silent", the reminder tap (not again for 10 min) | `core-assign.test.ts`; live 26 Nov | ✅ tests · ✅ live |
| Message with a button, first press wins, `editMessageText`, ephemeral reply to the presser | the same mechanics checked live on 23 Nov with `probe:buttons` (screenshot kept with the project notes) | ✅ live (probe), ✅ tests (core) |
| 13:10 three replies from Oleg's message, swipe, tap, reply as her with `business_connection_id` | `core-decision-quiet.test.ts`, e2e; live 26 Nov | ✅ tests · ✅ live |
| 24 h rule before replying as her (24 h still allowed, 24 h + 1 min blocked), missing "reply" right, disabled connection | `core-decision-quiet.test.ts`, mutation 3; in the simulator on a fake clock (27 Nov) | ✅ tests · ⏳ live |
| Business connection (Secretary mode, rights `can_reply`, `can_read_messages`; no Telegram Premium needed since [Bot API 10.0](https://core.telegram.org/bots/api-changelog#may-8-2026)) | live 23 Nov with `probe:business`; used live 26 Nov (replies as her, quiet-mode auto-reply) | ✅ live |
| Connection from before a restart fetched with `getBusinessConnection` | `core-decision-quiet.test.ts` (fake) | ✅ tests · ✅ live 26 Nov (indirect: the bot restarted for each role, no `business_connection` update arrived, replies as her worked; a successful fetch is not logged) |
| 15:00 quiet mode: one automatic reply per chat, urgent breaks through, ends by time | `core-decision-quiet.test.ts`, mutation 4; live 26 Nov (auto-reply, urgent) | ✅ tests · ✅ live (the end by time: tests only) |
| Others' messages reach a model only with consent | `core-planner.test.ts`, `core-decision-quiet.test.ts` | ✅ tests |
| 15:05 pickup on buttons: first press wins, every card changes, ephemeral to the presser, "Mike already took it" | `core-pickup-approach.test.ts`, mutation 2; live 26 Nov | ✅ tests · ✅ live |
| Pickup as an HTML widget (flag `widgets`), falls back to buttons on 400 | `core-pickup-approach.test.ts` (fake) | ⏳ Telegram answered `400 INPUT_MEDIA_WIDGET_NOT_ALLOWED` live on 23 Nov |
| 16:20 live location → ETA, route bar, family sees it, arrival, location lost, ignores other people's location | `core-pickup-approach.test.ts`, mutation 5; live 26 Nov on a real drive (ETA, bar, arrival) | ✅ tests · ✅ live (location lost: tests only) |
| Repeated update handled once | `core-day.test.ts`, `http-lens-bot.test.ts`, mutation 6 | ✅ tests |
| One long-polling loop → the day (fake Bot API over HTTP on 127.0.0.1) | `http-lens-bot.test.ts` | ✅ tests |
| No message text in logs | `core-day.test.ts`, `day.e2e.test.ts` | ✅ tests |
| `/lens/state`, `/lens/stream` (SSE), `/lens/tap`, lens key | `http-lens-bot.test.ts` | ✅ tests |
| Lens frames = the approved mock (texts, positions, G2 limits) | `core-lens.test.ts`, `day.e2e.test.ts` | ✅ tests |
| Glasses app draws all frames; tap, swipe down, swipe up reach `POST /lens/tap` | Even Hub simulator 0.9.5, 2026-11-23T20:16:54Z–20:17:46Z (`npm run sim:shots`, screenshots in `docs/simulator-2026-11-23/`); 27 Nov: the logged frames of 26 Nov, plus the idle screen, the team send, the decision and the 24 h block run in the simulator | ✅ simulator · ⏳ G2 |
| R1 ring: taps, swipes, long presses and double taps with SDK `eventSource` RING give the same actions as the glasses touchpad; unknown sources are ignored; the server logs the source of each tap and swipe | `tests/ring-input.test.ts`; mutation check 29 Nov (4 of 4 caught) | ✅ tests |
| Voice from the glasses mic → speech to text → "Ready to send" | `sdcode-lens-audio.test.ts`; the simulator mic (`--aid`) with a synthetic voice + the live bot, 25 Nov | ✅ tests · ✅ simulator · ⏳ G2 |
| English voice notes → Groq → the planner | `stt-groq.test.ts`; opt-in `stt-live.test.ts` 26 Nov; live 26 Nov | ✅ tests · ✅ live |
| The whole day end to end | `day.e2e.test.ts` = `npm run demo:day` | ✅ tests (fake clock, fake Bot API) |

`npm test`: 29 files, 279 tests passing; 6 more are opt-in live tests (`SDCODE_REAL_STT`, `SD_STT_LIVE`) and are skipped by default.

Mutation check (2026-11-23T20:12Z, on the code of that day; not re-run for the whole core since): six hand mutations of the core, each applied to the committed file and restored afterwards (`git diff` clean). All six were caught:

| Mutation | Failing tests |
|---|---|
| "Got it" counted twice | 1 |
| Last press wins | 6 |
| 24 h window `>` → `>=` | 1 |
| Automatic reply on every message | 1 |
| Anyone's location counts | 1 |
| Repeated update handled again | 3 |

Ring mutations (2026-11-29, on a copy of the committed code, the original left untouched; control run 279 passed): ring read as the left temple — 9 failing tests; ring read as unknown — 9; unknown source accepted — 1; ring swipe up and down swapped — 1. All four caught.

### Not checked yet

- **The reply blocked after 24 h** has not happened live; it is covered by tests and was shown in the simulator on a fake clock.
- **G2 hardware.** The simulator states that it is not the hardware:
  - Its font differs from the glasses.
  - Image-size limits are not enforced in it.
  - Raw Gray8 images, the `√` glyph and the swipe events (`SCROLL_TOP` / `SCROLL_BOTTOM`) have to be checked on G2.
- Voice from the glasses: tested with a fake recognizer and once with the real `stt-local` on a PCM fixture made by macOS `say` (2026-11-25, opt-in test `SDCODE_REAL_STT`). It also ran in the Even Hub simulator on 25 Nov with a synthetic voice (see "What ran live"). It has not run with her own voice through the glasses, or on G2. Whether `audioPcm` arrives as bytes, a number list or base64 is handled all three ways (`pcmBytes`).
- English speech to text: Groq is faked in `tests/stt-groq.test.ts`; the opt-in live test `tests/stt-live.test.ts` (`SD_STT_LIVE=1`, private recordings, not in the repo) ran on 2026-11-26: her accented English phrase → 0 word errors of 15 via Groq, both from the glasses PCM and from a Telegram `.oga`; the same phrase through `stt-local` → Cyrillic (the control); a Russian voice note through `stt-local` → Cyrillic as before.
- `LlmPlanner` with a real model: the model has not been chosen; tests use a fake provider.
- Who joined is kept across restarts in a private, git-ignored state file; the rounds of the day live in memory, and a restart forgets them.
- Hosting with a lens key: `main.ts --lens-key` reads it (`SAID_DONE_LENS_KEY` or the vault); listening beyond loopback (`--host`) refuses to start without it. The EventSource of the glasses app sends the key in the query (it cannot send headers).

## Plan → as it turned out

1. **Widget card → inline buttons.** `sendWidget` answered 400 `INPUT_MEDIA_WIDGET_NOT_ALLOWED` live on 23 Nov, even for minimal HTML. The card is a message with **I'll take it**, it is edited for everyone, and the presser gets an ephemeral reply. The widget path stays behind `widgets: true` and falls back to buttons if Telegram refuses it again.
2. **"Who is silent" comes from the team list in the config.** The Bot API does not list group members.
3. **"✓" is drawn as "√" on the lens.** The G2 font in the simulator draws nothing for "✓", "✔", "☑", "✗" and "⚠", but draws "√", "·", "→", "━" and "─". The server keeps the mock's texts word for word, and the glasses app swaps the glyph (`glasses/src/display.ts`, `deviceText`).
4. **Yes / No / 3% are pictures, not text boxes.** G2 text is left- and top-aligned in a proportional font, so a label cannot be centred in a box, and there is no fill for the selected one. All three options are drawn in the mock's pixel font: a frame for unselected, a lit box with the letters knocked out for selected. The icon plus three options is exactly the limit of 4 images.
5. **Image width.** The 9:30 bar is 285 px instead of the mock's 295, because image containers are at most 288 px wide.
6. **Extra frames.** The mock has six frames; the product also needs these, built on the same layout:
   - "Ready to send" (confirming her phrase).
   - Results and problems ("Replied to Oleg ✓", "Can't reply as you").
   - "location lost".
   - The idle screen.
7. **Choosing a reply.** The decision starts on the first option. A swipe moves the choice and a tap sends it. A double tap remains the system exit.
8. **"6 min → arrived" uses the first ETA** shown when Mike started. In the demo Mike starts sharing 2.8 km away at 4:20 PM, so the first frame has an empty bar rather than the mock's ten cells.
9. **Lens text is smaller than in the mock.** The mock used our 24 px pixel font; the firmware font has no size control.

## Secrets

The bot token, the lens key and the Groq key are read at run time, kept in memory and never printed; Bot API output passes through a filter that replaces the token with `<token>`.

**Simplest (for anyone running this):** put the values in the environment, or in a git-ignored `.env.local` in the repo root (copy `.env.example`):

```bash
SAID_DONE_BOT_TOKEN=<token from @BotFather>
SAID_DONE_LENS_KEY=<any long url-safe string, only with --lens-key>
SAID_DONE_GROQ_KEY=<Groq API key, only with "sttLanguage": "en">
```

**Vault (optional):** when a `SAID_DONE_*` value is empty, it is read from an Infisical vault through Universal Auth, with a machine credential (`{"clientId", "clientSecret"}` JSON) stored as a macOS Keychain generic password. Where to look is set only by environment variables (`VAULT_URL`, `VAULT_PROJECT_ID`, `VAULT_ENV`, `VAULT_BOT_TOKEN_PATH`/`_NAME`, `VAULT_LENS_KEY_PATH`/`_NAME`, `KEYCHAIN_BOT_ITEM`, `VAULT_STT_PROJECT_ID`/`_ENV`/`_PATH`/`_NAME`, `KEYCHAIN_STT_ITEM`; see `.env.example`). A missing variable stops the start with an error that names it. Variables already set in the environment win over `.env.local`.

Commands that read the vault and then call Telegram start with `VAULT_EGRESS_OK=api.telegram.org` (local egress guard).

## Layout

| Folder | What it is |
|---|---|
| `server/src/core/` | The day: clock, people, planner, lens frames and layouts, the five moments, the router. No network; the Bot API is a port |
| `server/src/fake/` | In-memory Bot API for tests and the demo |
| `server/src/demo/`, `server/demo/` | The approved day as a script (`npm run demo:day`) |
| `server/src/` | Bot API client, secrets reader (env or vault), long polling, HTTP, config, widget HTML |
| `server/src/probes/`, `server/probes/` | Day-1 live probes (`npm run probe:<name>`) |
| `widget/card.html` | The pickup card as a Telegram HTML widget (from the chosen design `card-C`) |
| `glasses/` | Even Hub app, from `even-realities/evenhub-templates/minimal` (MIT) |
| `tests/` | vitest; fake Bot API (in memory, and over HTTP on 127.0.0.1) and a fake vault, so no test touches the network |
| `tools/sim-shots.ts` | Simulator screenshots through its automation API |

## Probes (day 1)

Every probe prints only results and Bot API errors (`Bot API error in <method>: <code> <description>`). Listening probes skip updates that were queued before they started and stop after `--listen` seconds or Ctrl-C. Only one process may poll the bot at a time (a second one gets 409 Conflict).

| Probe | Command | What it checks |
|---|---|---|
| whoami | `VAULT_EGRESS_OK=api.telegram.org npm run probe:whoami` | `getMe` (`BotFullInfo` since Bot API 10.5), token from `SAID_DONE_BOT_TOKEN` or the vault |
| widget | `… npm run probe:widget -- --chat <id> [--chat <id2> …] [--sequence open,taken] [--listen 180]` | `sendWidget`, `editMessageWidgetData`, `widget_query` |
| invite | `… npm run probe:invite -- [--payload family] [--listen 300] [--greet]` | botinvite and `?start=` links, `write_access_allowed.inviter` |
| buttons | `… npm run probe:buttons -- --chat <id> [--listen 180] [--no-ephemeral]` | inline buttons, first press wins, `editMessageText`, ephemeral reply |
| group | `… npm run probe:group -- --chat <group id> [--label "Got it"] [--expect 9] [--listen 300]` | "Got it" count |
| location | `… npm run probe:location -- --target <lat,lon> [--place Daycare] [--radius 80] [--listen 900]` | live location → distance, ETA |
| datetime | `… npm run probe:datetime -- --chat <id> [--at 2026-11-24T11:30:00-05:00]` | `date_time` entity |
| business | `… npm run probe:business -- [--listen 900]` | business updates (print only) |

### Glasses

```bash
cd glasses
npm run dev            # Vite on :5173
npm run simulate       # local evenhub-simulator pointed at the dev server
npx evenhub qr --url "http://<LAN-IP>:5173"   # sideload to G2 from the Even app (Scan QR)
npm run pack           # .ehpk (a packed build: [Release v0.1.0](https://github.com/NadyKor15/said-and-done-app/releases/tag/v0.1.0))
```

The app reads `VITE_SERVER_URL` (default `http://localhost:8787`). The server origin must be in `app.json` → `permissions` → `network.whitelist`: add the LAN origin for hardware and the HTTPS origin for the demo. A tap sends `click`, a swipe sends `up`/`down` (the R1 ring sends the same, with source `ring`), and a double tap exits with the system confirmation.

## What the API turned out to be, compared with our plan (day 1)

1. **Widget size:** the HTML may be up to 32 768 bytes, but it must also be at most **4 096 bytes after zlib level 9**. Ours is 6 743 bytes, or 2 725 compressed.
2. **Widget profile:** `zoom` and named fonts are removed, and there is no network. The card is rebuilt at one scale (`--u = min(1.15px, 100vw/374)`).
3. **Widget state:** the HTML never changes after sending. The state is `chat_data` (≤ 1024 bytes), written by the bot with `editMessageWidgetData`. A press is `widget_query`, answered with `answerWidgetQuery` within 15 s.
4. **Widgets in production work only in private chats with the bot.** On 23 Nov our bot got 400 `INPUT_MEDIA_WIDGET_NOT_ALLOWED` (see Plan → as it turned out).
5. **getMe** returns `BotFullInfo` since 10.5.
6. **Ephemeral replies** (10.4): `sendMessage` with `ephemeral_message_parameters: { callback_query_id }` and **no `chat_id`**, then `answerCallbackQuery`. Delivery is not guaranteed, so the core falls back to a toast.
7. **botinvite** (10.5): only the bot owner can use `https://t.me/botinvite/<bot>`. The invited person arrives as `write_access_allowed.inviter`.
8. **Live location:** no Bot API method asks a user to share live location; the person starts it in Telegram (📎 → Location → Share My Live Location).
9. **Groups:** the Bot API cannot list group members.
10. **Business:** works in Secretary mode; since [Bot API 10.0](https://core.telegram.org/bots/api-changelog#may-8-2026) (8 May 2026) business bots work without Telegram Premium. The bot can answer as her only in chats with an incoming message in the last 24 h.
11. **Even Hub SDK** on npm is 0.0.16. Image containers are 20–288 × 20–144 px. There are at most 8 text and 4 image containers, exactly one of them captures input, and text brightness is 0–4.

## Dependencies

| Package | Where | Why |
|---|---|---|
| `typescript` 5.9.3 | root, glasses (dev) | type checking |
| `vitest` 5.1.0 | root (dev) | tests |
| `@types/node` 22.20.5 | root (dev) | Node types for Node 22 |
| `@evenrealities/even_hub_sdk` 0.0.16 | glasses | the G2 bridge (display, input) |
| `vite` 5.4.21 | glasses (dev) | dev server and bundle, as in the official template |
| `@evenrealities/evenhub-cli` 0.2.0, `@evenrealities/evenhub-simulator` 0.9.5 | glasses (dev) | QR sideload, `.ehpk` packing, simulator. Installed locally |

The server has no runtime dependencies: it uses Node's built-in `fetch`, `http`, `zlib` and `child_process`. Node 22.14 or newer; TypeScript runs through Node's type stripping.

## What existed before 23 Nov 2026

Nothing except open-source code by others:

- The packages listed above, all published before 23 Nov 2026.
- The Even Realities `evenhub-templates/minimal` template (MIT, commit `8cb0135` of 7 Aug 2026), which `glasses/` is based on.

The first commit is from 23 Nov 2026, and all code here was written from that day on (this public copy was published later and keeps the original commit dates). The lens icons and pixel font (`glasses/src/icons.ts`, `glasses/src/font.ts`) come from this project's own design mock-up, made that same day.

## License

This project is licensed under the Apache License 2.0; see [LICENSE](LICENSE) and [NOTICE](NOTICE). The app in `glasses/` is based on the Even Realities template `even-realities/evenhub-templates/minimal`, which is under the MIT License; its license notice is in [glasses/LICENSE-evenhub-templates](glasses/LICENSE-evenhub-templates).
