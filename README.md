# Said & Done

One phrase to the Even G2 glasses: everyone in Telegram gets their own part, the lens shows only the answer, and acting takes one tap.
Built for "Heads Up: Even Realities" (Telegram track). Branch `day2-core`: the core of all five moments of the day with tests, on top of the `day1-probes` skeleton.

## How it works

A mother of two with a job, one day, five moments. She speaks (or types) to the bot; people get their part in Telegram; the lens shows one thing and a tap acts.

| Time | Moment | What happens | Code |
|---|---|---|---|
| 9:30 | Tasks | Her phrase is split into one message for the work group and personal tasks. She sees a preview and confirms (Telegram button or a tap). The group gets the message with **Got it** and a live count; each named person gets their task in a private chat with **I'll take it**. Lens: "Team: 8 of 10 got it · Oleg took the call · Anya: silent". A tap reminds whoever is silent. | `server/src/core/moments/assign.ts` |
| 13:10 | Decision | Oleg writes to her personal account. The planner prepares a summary and three replies. Lens: "Oleg is waiting · Jane: ship Dec 5 if 5% off · Yes No 3%". A swipe moves the choice, a tap sends it **as her** through the business connection, only within 24 h of his message. Otherwise she sees why. | `moments/decision.ts`, `core/business.ts` |
| 15:00 | Quiet mode | "Quiet mode until 4". Anyone who writes gets one automatic reply as her (once per chat) and nothing reaches the lens. Urgent messages break through (a list of people and words, then `Planner.isUrgent`): "quiet mode · Nanny: URGENT · Daycare closes today at 4:30". It ends at that time. | `moments/quiet.ts` |
| 15:05 | Who picks up Ronan | "Who picks up Ronan at 4:30?". Mike, Grandma and the Nanny each get "Ronan at 4:30 – no one to pick up" with **I'll take it** in their private chat with the bot (and in a family group, if one is set). The first press wins, every card changes, the presser gets an ephemeral reply, a later presser gets "Mike already took it". Lens: "Mike is picking up Ronan ✓". | `moments/pickup.ts` |
| 16:20 | Mike on his way | Mike shares live location with the bot. Lens: "Mike to Daycare · 6 min" with a route bar. The family's cards show the same. Inside the radius: "Ronan is with Mike ✓ · ━━━ 6 min → arrived · Grandma and Nanny see the same". If no fix arrives for 5 minutes, or he stops sharing, the lens says "location lost". | `moments/approach.ts` |

Around them:

- `server/src/core/day.ts` sends every Telegram update to its moment. Her own words choose the moment: "quiet …" turns on quiet mode, "who picks up …" starts the pickup, anything else becomes tasks. It also handles joining (`/start <code>`, botinvite from her) and handles each `update_id` once.
- `server/src/core/planner.ts` defines the `Planner` interface (`splitAssignments`, `proposeReplies`, `isUrgent`) with these implementations:
  - `RulePlanner`: deterministic, used by tests and the offline demo.
  - `LlmPlanner`: any provider behind one `complete()` call; its output is checked and rejected if malformed.
  - `FallbackPlanner`: uses the rules when the model fails and logs the method name only.
  - `ConsentPlanner`: another person's message goes to a model only if that person agreed (`llmConsent`).

  No model is selected and no key is configured here.
- `server/src/core/lens.ts` turns frames into layouts. The six frames are word for word from the approved mock (`docs/ui/2026-11-23-image-first-day/html/lens-A.html`) at its pixel positions. `checkLayout` enforces the G2 limits. `lens-hub.ts` holds the current frame: a moment that shows a frame also gets the taps.
- `server/src/http.ts` serves the glasses: `GET /lens/state`, `GET /lens/stream` (Server-Sent Events), `POST /lens/tap` `{"action":"click"|"up"|"down"}` and `POST /lens/audio` (her voice from the glasses mic, below). `/lens/*` answers only loopback and tailnet peers (127/8, ::1, 100.64/10, fd7a:115c:a1e0::/48); with `--lens-key` every call needs the key, and `/lens/audio` always does.
- **Voice from the glasses** (`server/src/lens-audio.ts`, `glasses/src/main.ts`, lane CT2511-SDCODE): long press on the glasses = push to talk (release sends); on the idle frame a tap starts and the next tap sends. The app opens the mic with `bridge.audioControl(true, AudioInputSource.Glasses)`, collects `audioEvent.audioPcm` (16 kHz mono s16le, 100 ms per event) and posts it in ~0.5 s chunks: `POST /lens/audio?session=<id>&seq=<n>[&end=1][&via=hold|tap]`. The lens shows "Listening… · recording · N s" over the current frame (taps go nowhere meanwhile), then "Heard ✓". The last chunk goes to speech to text (next item) through a temp WAV that is deleted right after, and the text goes to the same `say` as typed words and Telegram voice notes. If nothing comes of it (too short, nothing recognized, recognizer error, no end within 10 s), the covered frame and its taps come back. At most 30 s per phrase. Log: `audio from glasses: N chunks, N events, X s → text N chars → <moment> (stt X s, end → moment X s)`, never the words.
- **Speech to text by language** (`server/src/stt-groq.ts`), config `sttLanguage`, for both Telegram voice notes and the glasses mic: `auto` (default) and `ru` → `stt-local` (parakeet, on the Mac that runs the bot, as before); `en` → Groq `whisper-large-v3` with `language=en`, a **cloud** call: her audio leaves the Mac. The on-device model picks the language by itself and writes English with an accent in Cyrillic, hence the split. Each phrase sent to Groq logs `stt: groq(en) cloud` (never the words). The Groq key is read from the vault (vault-project-stt `/vault-path-stt`, reader identity from the Keychain) and kept in memory only. Optional `sttEnglish: {engine: "local-then-groq", localModel, localRevision}` reads English first on the Mac with parakeet v2 (English only, `mlx-community/parakeet-tdt-0.6b-v2` pinned to a commit, from the local cache, offline, one CLI process per phrase; `stt: parakeet-v2(en) local`), and Groq only if it fails, times out or hears nothing. Default `engine: "groq"`: on her accented phrase v2 made 2 word errors of 15, one of them the addressee's name ("Oleg" → "Alyaq"), so nobody got a personal task (2026-11-26). Since then the planner reads address forms without commas at a phrase or sentence start, for roster names and before an errand verb only ("Oleg call Jane", "Tell Anya print…", and "called"/"sent", which speech to text writes for "call"/"send"); "Oleg took the call" or "Oleg is waiting" stay as they are. `sttEnglish.nameSnap` (default `false`) also snaps a misheard roster name in the local v2 text (`server/src/name-snap.ts`: same sound key, not an ordinary word or a known proper name, exactly one candidate). On 15 phrases of hers (12 addressees): v2 7/12, v2 + snapping 11/12, Groq 11/12, Groq + snapping 12/12, no task ever given to someone not named.
- Names in what the bot writes come from the config: `people[].name` and `kids[].name` (her `/start` hint, the family welcome, the pickup texts, the widget preview). Renaming someone is a config change only; keep the `key`. A config without `kids[]` still works; the texts then name no kid.
- One person, no group ("Oleg, call Jane…"): after the send the lens shows "Sent ✓ · Oleg" for 2.5 s (a tap skips it), then the usual summary.
- Log lines for the tech part, counted from what really happened: `assign: round N send K → work group | <key> (private), msg <id>` and `assign: round N: K sends`; `pickup: round N edit K → <key> card | family group card | her status, msg <id>` and `pickup: round N: K edits`.
- `server/src/main.ts` runs one long-polling loop for `message`, `edited_message`, `callback_query`, `business_connection`, `business_message`, `edited_business_message` and `deleted_business_messages` (plus `widget_query` when widgets are on), with a 30-second clock tick. Logs carry ids, update types and text lengths, never the text.
- `glasses/` is the Even Hub app. It draws the server's layout with SDK containers and sends taps and swipes back.
  - Containers are created once, rebuilt when the set of containers changes, and otherwise only changed texts and images are upgraded.
  - Images are raw Gray8: the mock's pixel icons, the 9:30 blocks, and the three reply options.

### Run it

```bash
npm install && (cd glasses && npm install)   # local only, nothing global
npm test                                      # all tests, no network
npm run typecheck && (cd glasses && npm run build)
npm run demo:day                              # the whole day on a fake clock, prints every lens frame
npm run server -- --demo                      # lens server cycling through the demo frames (for the glasses app)
npm run server -- --config said-and-done.config.json   # the bot (token from the vault, see below)
npm run server -- --config said-and-done.config.json --stt local --lens-key --audio --host <tailnet ip>
                                              # + voice from the glasses; LENS_KEY from the vault (vault-project /vault-path)
(cd glasses && VITE_SERVER_URL=http://<host>:8787 VITE_LENS_KEY=<from the vault, never in a file> npm run build)
npm run sim:shots                             # glasses app in the Even Hub simulator, 8 screenshots (macOS arm64)
```

`said-and-done.config.json` (not in git, it holds real Telegram ids) has the shape of `said-and-done.example.json`: the owner, time zone, work group, daycare point, urgent people and words, the quiet-mode reply, the people with their `?start=` codes, and `widgets` (default `false`).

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

## Status: function → confirmed by → status

| Function | Confirmed by | Status |
|---|---|---|
| 9:30 phrase → group message + personal tasks (EN and RU phrase) | `tests/core-planner.test.ts`, `core-assign.test.ts` | ✅ tests |
| Preview to her, Send / Cancel, only she can send, only once; send by a lens tap | `core-assign.test.ts` | ✅ tests |
| "Got it" count by the team list (a second press counts once, people outside the list are not counted) | `core-assign.test.ts`, mutation 1 | ✅ tests |
| "I'll take it" (only the addressee), "silent", the reminder tap (not again for 10 min) | `core-assign.test.ts` | ✅ tests |
| Message with a button, first press wins, `editMessageText`, ephemeral reply to the presser | the same mechanics checked live on 23.11 with `probe:buttons` (screenshot kept with the project notes) | ✅ live (probe), ✅ tests (core) |
| 13:10 three replies from Oleg's message, swipe, tap, reply as her with `business_connection_id` | `core-decision-quiet.test.ts`, e2e | ✅ tests · ⏳ live |
| 24 h rule before replying as her (24 h still allowed, 24 h + 1 min blocked), missing "reply" right, disabled connection | `core-decision-quiet.test.ts`, mutation 3 | ✅ tests |
| Business connection (Secretary mode, no Premium, rights `can_reply`, `can_read_messages`) | live 23.11 with `probe:business` | ✅ live |
| Connection from before a restart fetched with `getBusinessConnection` | `core-decision-quiet.test.ts` (fake) | ✅ tests · ⏳ live |
| 15:00 quiet mode: one automatic reply per chat, urgent breaks through, ends by time | `core-decision-quiet.test.ts`, mutation 4 | ✅ tests · ⏳ live |
| Others' messages reach a model only with consent | `core-planner.test.ts`, `core-decision-quiet.test.ts` | ✅ tests |
| 15:05 pickup on buttons: first press wins, every card changes, ephemeral to the presser, "Mike already took it" | `core-pickup-approach.test.ts`, mutation 2 | ✅ tests · ⏳ live (core); the button mechanics ✅ live (probe) |
| Pickup as an HTML widget (flag `widgets`), falls back to buttons on 400 | `core-pickup-approach.test.ts` (fake) | ⏳ Telegram answered `400 INPUT_MEDIA_WIDGET_NOT_ALLOWED` live on 23.11 |
| 16:20 live location → ETA, route bar, family sees it, arrival, location lost, ignores other people's location | `core-pickup-approach.test.ts`, mutation 5 | ✅ tests · ⏳ live |
| Repeated update handled once | `core-day.test.ts`, `http-lens-bot.test.ts`, mutation 6 | ✅ tests |
| One long-polling loop → the day (fake Bot API over HTTP on 127.0.0.1) | `http-lens-bot.test.ts` | ✅ tests |
| No message text in logs | `core-day.test.ts`, `day.e2e.test.ts` | ✅ tests |
| `/lens/state`, `/lens/stream` (SSE), `/lens/tap`, lens key | `http-lens-bot.test.ts` | ✅ tests |
| Lens frames = the approved mock (texts, positions, G2 limits) | `core-lens.test.ts`, `day.e2e.test.ts` | ✅ tests |
| Glasses app draws all frames; tap, swipe down, swipe up reach `POST /lens/tap` | Even Hub simulator 0.9.5, 2026-11-23T20:16:54Z–20:17:46Z (`npm run sim:shots`, screenshots in `docs/simulator-2026-11-23/`) | ✅ simulator · ⏳ G2 |
| The whole day end to end | `day.e2e.test.ts` = `npm run demo:day` | ✅ tests (fake clock, fake Bot API) |

`npm test`: 18 files, 159 tests, all passing.

Mutation check (2026-11-23T20:12Z): six hand mutations of the core, each applied to the committed file and restored afterwards (`git diff` clean). All six were caught:

| Mutation | Failing tests |
|---|---|
| "Got it" counted twice | 1 |
| Last press wins | 6 |
| 24 h window `>` → `>=` | 1 |
| Automatic reply on every message | 1 |
| Anyone's location counts | 1 |
| Repeated update handled again | 3 |

### Not checked yet

- **Nothing live from this branch.** The bot, the moments, business replies, quiet mode and live location have not been run on real accounts. This branch made no Telegram calls at all.
- **G2 hardware.** The simulator states that it is not the hardware:
  - Its font differs from the glasses.
  - Image-size limits are not enforced in it.
  - Raw Gray8 images, the `√` glyph and the swipe events (`SCROLL_TOP` / `SCROLL_BOTTOM`) have to be checked on G2.
- Ephemeral replies in private chats with the bot (the probe checked them in a group).
- Voice from the glasses: tested with a fake recognizer and once with the real `stt-local` on a PCM fixture made by macOS `say` (2026-11-25, opt-in test `SDCODE_REAL_STT`). Not yet run in the Even Hub simulator with its mic (`--aid`), and not on G2; the probe runbook is `docs/nadya/even-realities-2026-11/video-2026-11-24/PROBE-SDCODE.md` in the project. Whether `audioPcm` arrives as bytes, a number list or base64 is handled all three ways (`pcmBytes`).
- English speech to text: Groq is faked in `tests/stt-groq.test.ts`; the opt-in live test `tests/stt-live.test.ts` (`SD_STT_LIVE=1`, private recordings, not in the repo) ran on 2026-11-26: her accented English phrase → 0 word errors of 15 via Groq, both from the glasses PCM and from a Telegram `.oga`; the same phrase through `stt-local` → Cyrillic (the control); a Russian voice note through `stt-local` → Cyrillic as before.
- `LlmPlanner` with a real model: the model has not been chosen; tests use a fake provider.
- State lives in memory: a restart forgets the rounds of the day.
- Hosting with a lens key: `main.ts --lens-key` sets it from the vault; listening beyond loopback (`--host`) refuses to start without it. The EventSource of the glasses app sends the key in the query (it cannot send headers).

## Plan → as it turned out

1. **Widget card → inline buttons.** `sendWidget` answered 400 `INPUT_MEDIA_WIDGET_NOT_ALLOWED` live on 23.11, even for minimal HTML. The card is a message with **I'll take it**, it is edited for everyone, and the presser gets an ephemeral reply. The widget path stays behind `widgets: true` and falls back to buttons if Telegram refuses it again.
2. **"Who is silent" comes from the team list in the config.** The Bot API does not list group members.
3. **"✓" is drawn as "√" on the lens.** The G2 font in the simulator draws nothing for "✓", "✔", "☑", "✗" and "⚠", but draws "√", "·", "→", "━" and "─". The server keeps the mock's texts word for word, and the glasses app swaps the glyph (`glasses/src/display.ts`, `deviceText`).
4. **Yes / No / 3% are pictures, not text boxes.** G2 text is left- and top-aligned in a proportional font, so a label cannot be centred in a box, and there is no fill for the selected one. All three options are drawn in the mock's pixel font: a frame for unselected, a lit box with the letters knocked out for selected. The icon plus three options is exactly the limit of 4 images.
5. **Image width.** The 9:30 bar is 285 px instead of the mock's 295, because image containers are at most 288 px wide.
6. **Extra frames.** The mock has six frames; the product also needs these, built on the same layout:
   - "Ready to send" (confirming her phrase).
   - Results and problems ("Replied to Oleg ✓", "Can't reply as you").
   - "location lost".
   - The idle screen.
7. **Choosing a reply.** The decision starts on the first option. A swipe moves the choice and a tap sends it. Double tap stays the system exit.
8. **"6 min → arrived" uses the first ETA** shown when Mike started. In the demo Mike starts sharing 2.8 km away at 4:20 PM, so the first frame has an empty bar rather than the mock's ten cells.
9. **The text of the lens font is smaller than in the mock.** The mock used our 24 px pixel font; the firmware font has no size control.

## Bot token

Read at run time from the Infisical vault (project vault-project, environment `env`, path `/vault-path`, key `VAULT_KEY_BOT`) through Universal Auth with the machine credential from the macOS Keychain item `KEYCHAIN_ITEM`. Nothing is written to disk, there is no `.env`, and output passes through a filter that replaces the token with `<token>`.

Commands that read the vault and then call Telegram start with `VAULT_EGRESS_OK=api.telegram.org` (local egress guard).

## Layout

| Folder | What it is |
|---|---|
| `server/src/core/` | The day: clock, people, planner, lens frames and layouts, the five moments, the router. No network; the Bot API is a port |
| `server/src/fake/` | In-memory Bot API for tests and the demo |
| `server/src/demo/`, `server/demo/` | The approved day as a script (`npm run demo:day`) |
| `server/src/` | Bot API client, vault token reader, long polling, HTTP, config, widget HTML |
| `server/src/probes/`, `server/probes/` | Day-1 live probes (`npm run probe:<name>`) |
| `widget/card.html` | The pickup card as a Telegram HTML widget (from the chosen design `card-C`) |
| `glasses/` | Even Hub app, from `even-realities/evenhub-templates/minimal` (MIT) |
| `tests/` | vitest; fake Bot API (in memory, and over HTTP on 127.0.0.1) and a fake vault, so no test touches the network |
| `tools/sim-shots.ts` | Simulator screenshots through its automation API |

## Probes (day 1)

Every probe prints only results and Bot API errors (`Bot API error in <method>: <code> <description>`). Listening probes skip updates that were queued before they started and stop after `--listen` seconds or Ctrl-C. Only one process may poll the bot at a time (a second one gets 409 Conflict).

| Probe | Command | What it checks |
|---|---|---|
| whoami | `VAULT_EGRESS_OK=api.telegram.org npm run probe:whoami` | `getMe` (`BotFullInfo` since Bot API 10.5), token from the vault |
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
npm run pack           # .ehpk
```

The app reads `VITE_SERVER_URL` (default `http://localhost:8787`). The server origin must be in `app.json` → `permissions` → `network.whitelist`: add the LAN origin for hardware and the HTTPS origin for the demo. A tap sends `click`, a swipe sends `up`/`down`, and a double tap exits with the system confirmation.

## What the API turned out to be, compared with our plan (day 1)

1. **Widget size:** the HTML may be up to 32 768 bytes, but it must also be at most **4 096 bytes after zlib level 9**. Ours is 6 743 bytes, or 2 725 compressed.
2. **Widget profile:** `zoom` and named fonts are removed, and there is no network. The card is rebuilt at one scale (`--u = min(1.15px, 100vw/374)`).
3. **Widget state:** the HTML never changes after sending. The state is `chat_data` (≤ 1024 bytes), written by the bot with `editMessageWidgetData`. A press is `widget_query`, answered with `answerWidgetQuery` within 15 s.
4. **Widgets in production work only in private chats with the bot.** On 23.11 our bot got 400 `INPUT_MEDIA_WIDGET_NOT_ALLOWED` (see Plan → as it turned out).
5. **getMe** returns `BotFullInfo` since 10.5.
6. **Ephemeral replies** (10.4): `sendMessage` with `ephemeral_message_parameters: { callback_query_id }` and **no `chat_id`**, then `answerCallbackQuery`. Delivery is not guaranteed, so the core falls back to a toast.
7. **botinvite** (10.5): only the bot owner can use `https://t.me/botinvite/<bot>`. The invited person arrives as `write_access_allowed.inviter`.
8. **Live location:** no Bot API method asks a user to share live location; the person starts it in Telegram (📎 → Location → Share My Live Location).
9. **Groups:** the Bot API cannot list group members.
10. **Business:** works in Secretary mode without Premium. The bot can answer as her only in chats with an incoming message in the last 24 h.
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

## What existed before 23.11

Nothing except open-source libraries:

- The packages listed above, all published before 23.11.2026.
- The Even Realities `evenhub-templates/minimal` template (MIT, commit 8cb0135 of 2026-08-07), which `glasses/` is based on.

The repository was created on 2026-11-23, and all code here was written from that day on. The lens icons and pixel font (`glasses/src/icons.ts`, `glasses/src/font.ts`) come from our own mock of the same day.
