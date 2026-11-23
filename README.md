# Said & Done

One phrase to the Even G2 glasses: everyone in Telegram gets their own part, the lens shows only the answer, and acting takes one tap.
Built for "Heads Up: Even Realities" (Telegram track). This branch, `day1-probes`, is the repository skeleton plus live probes of the new Telegram features the product depends on.

## Layout

| Folder | What it is |
|---|---|
| `server/src/` | Bot API client, vault token reader, long polling, HTTP for the glasses and the widget preview, the domain logic (pickup card, "Got it" tally, live-location approach, `date_time` text, invite links, lens lines) |
| `server/src/probes/` | Logic of each probe (tested) |
| `server/probes/` | Thin command-line entries: `npm run probe:<name>` |
| `widget/card.html` | The pickup card as a Telegram HTML widget (from the chosen design `card-C`) |
| `glasses/` | Even Hub app, from `even-realities/evenhub-templates/minimal` (MIT) |
| `tests/` | vitest; a fake Bot API and a fake vault on 127.0.0.1, so no test touches the network |

## Requirements

Node 22.14 or newer (`.nvmrc` = 22; also checked on Node 26). TypeScript runs directly through Node's type stripping, so the server has no build step and no runtime dependencies.

```bash
npm install            # root: typescript, vitest, @types/node
npm test               # all tests, no network
npm run typecheck
npm run widget:size    # widget against Telegram's size limits, no network
```

## Bot token

Read at run time from the Infisical vault (project vault-project, environment `env`, path `/vault-path`, key `VAULT_KEY_BOT`) through Universal Auth with the machine credential from the macOS Keychain item `KEYCHAIN_ITEM`. Nothing is written to disk, there is no `.env`, and output passes through a filter that replaces the token with `<token>`.

Commands that read the vault and then call Telegram start with `VAULT_EGRESS_OK=api.telegram.org` (local egress guard).

## Probes

Every probe prints only results and Bot API errors (`Bot API error in <method>: <code> <description>`). Listening probes skip updates that were queued before they started and stop after `--listen` seconds or Ctrl-C. Only one process may poll the bot at a time (a second one gets 409 Conflict). Each probe passes its own `allowed_updates`, and Telegram keeps that list for the next `getUpdates` call.

| Probe | Command | What it checks | Expected result |
|---|---|---|---|
| whoami | `VAULT_EGRESS_OK=api.telegram.org npm run probe:whoami` | `getMe` (returns `BotFullInfo` since Bot API 10.5), token from the vault | id, `@SaidDoneBot`, flags, botinvite and start links |
| widget | `… npm run probe:widget -- --chat <id> [--chat <id2> …] [--sequence open,taken] [--delay 3] [--who Mike]` | `sendWidget` with the card in state "before" (`chat_data`), then `editMessageWidgetData` to "Mike is picking up Ronan ✓". With `--sequence open,taken,live,done` it also shows the ETA and the arrival | Card appears in each private chat and changes in place after `--delay` s, with no "edited" mark. If `--who` is one of the recipients, their own card says "You're picking up Ronan at 4:30 ✓" |
| widget, live presses | `… npm run probe:widget -- --chat <id> --chat <id2> --listen 180` | Taps inside the card: `TelegramWidget.request('take')` → `widget_query` → `answerWidgetQuery` + `editMessageWidgetData` on every recipient's card | The first person to tap takes it and every card changes. A later tap shows "<name> already took it". "Share live location" shows a hint |
| invite | `… npm run probe:invite -- [--payload family] [--listen 300] [--greet]` | Prints `https://t.me/botinvite/SaidDoneBot` and `https://t.me/SaidDoneBot?start=<payload>`. Listens for `/start <payload>` and for the service message `write_access_allowed` with `inviter` | `botinvite: <name> invited by <owner>` or `start: <name> payload "<p>"`. With `--greet` the bot sends one welcome message to that person |
| buttons | `… npm run probe:buttons -- --chat <id> [--listen 180] [--no-ephemeral]` | Fallback card without a widget: inline buttons, `callback_query`, first press wins, `editMessageText`, ephemeral reply only for the presser (`ephemeral_message_parameters.callback_query_id`, no `chat_id`) | The message becomes "Mike is picking up Ronan ✓" for everyone. Only the presser sees "You're picking up…". If the ephemeral send is refused, the printed line says `toast (ephemeral failed: …)` and the presser gets a notification instead |
| group | `… npm run probe:group -- --chat <group id> [--label "Got it"] [--expect 9] [--listen 300]` | One message to the group with a "Got it" button, a count of who pressed, and an ephemeral "Noted ✓" | Message footer "Accepted N of M" and the names of who pressed. Pressing again changes nothing |
| location | `… npm run probe:location -- --target <lat,lon> [--place Daycare] [--radius 80] [--listen 900]` | Live location shared to the bot: the first point arrives as `message.location`, each move as `edited_message`. Prints distance, ETA (measured speed) and the lens lines | `Mike · 2.4 km to Daycare · ~4 min (live update)`, then `arrived ✓` inside the radius |
| datetime | `… npm run probe:datetime -- --chat <id> [--at 2026-11-24T11:30:00-05:00] [--format t]` | `sendMessage` with a `date_time` entity (UTF-16 offsets, format `r\|w?[dD]?[tT]?`) | Text "Call moved to 11:30 AM ET…". Each reader sees the time in their own zone, and `kept: true` means Telegram returned the entity |
| business | `… npm run probe:business -- [--listen 900]` | `business_connection`, `business_message`, `edited_business_message`, `deleted_business_messages`. Print only, nothing is sent on anyone's behalf | One line per update. Nothing arrives until Business Mode is on for the bot (see below) |

`--chat` for widgets must be a private chat with the bot: the person has pressed Start or was invited through botinvite.

### Server and widget preview

```bash
npm run server -- --no-bot             # HTTP only: http://localhost:8787
VAULT_EGRESS_OK=api.telegram.org npm run server -- --target 25.76,-80.19   # + bot on long polling
```

- `GET /glasses/state` returns the lens lines (CORS `*`), `POST /glasses/tap` runs the tap action.
- `GET /widget/card.html` returns the widget, and `GET /widget/preview?state=open|mine|taken|live|done` shows it in a browser with a stand-in `TelegramWidget`. A browser draws things that Telegram apps strip, so the real check is in Telegram.

### Glasses

```bash
cd glasses
npm install            # local only: SDK, vite, evenhub CLI and simulator as devDependencies (nothing global)
npm run dev            # Vite on :5173
npm run simulate       # local evenhub-simulator pointed at the dev server
npx evenhub qr --url "http://<LAN-IP>:5173"   # sideload to G2 from the Even app (Scan QR)
npm run pack           # .ehpk
```

The app polls `VITE_SERVER_URL` (default `http://localhost:8787`) and draws the lines in one text container. A tap calls `POST /glasses/tap`, and a double tap exits with the system confirmation. The server origin must be in `app.json` → `permissions` → `network.whitelist`: add the LAN origin for hardware and the HTTPS origin for the demo.

## What the API turned out to be, compared with our plan

1. **Widget size:** the HTML may be up to 32 768 bytes, but it must also be at most **4 096 bytes after zlib level 9**. Ours is 6 743 bytes and 2 725 compressed (Python's zlib, the same count the server uses).
2. **Widget profile:** `zoom` is not supported (`card-C.html` scaled each state with it), named fonts are removed (`-apple-system` becomes `system-ui`), and there is no network. The card is rebuilt at one scale: sizes use a unit `--u = min(1.15px, 100vw/374)`, where `vw` is the bubble width. The JavaScript runs in QuickJS.
3. **Widget state:** the HTML never changes after sending. The state is `chat_data` (≤ 1024 bytes per message, written only by the bot with `editMessageWidgetData`) or `public_data`. A button inside the widget is `TelegramWidget.request(data ≤ 64 bytes)`. The bot receives it as `widget_query`, must answer with `answerWidgetQuery` within 15 s, and the answer does not change the state. Each recipient has their own message in a private chat, so the bot edits every card. A shared widget (`is_shared` + `editSharedWidgetData`) would be one edit, but open cards would see it only by polling (`watchPublicData`, at least every 5 s).
4. **Widgets in production work only in private chats with the bot**, and they cannot be forwarded (protected content). Groups, inline mode and forwards work only on the test server.
5. **getMe** returns `BotFullInfo` since 10.5 (22.11.2026): new fields such as `has_topic_sidebar` and `needs_inline_query_location`, and `can_connect_to_business` moved there.
6. **Ephemeral replies** (10.4): `sendMessage` with `ephemeral_message_parameters: { callback_query_id }` and **no `chat_id`** works in any chat except channel DMs, and the bot must still call `answerCallbackQuery`. Delivery is not guaranteed. A bot that is a group admin can send an ephemeral message to any member at any time with `receiver_user_id`.
7. **botinvite** (10.5): only the bot owner can use `https://t.me/botinvite/<bot>` (up to 10 people at once). The invited person arrives as a service message `write_access_allowed.inviter`.
8. **Live location:** no Bot API method asks a user to share live location, and widgets have no geolocation. The person starts it themselves (📎 → Location → Share My Live Location). A `request_location` keyboard button sends one point and works only in private chats.
9. **Groups:** the Bot API cannot list group members, so "Anya is silent" needs a roster we already know. Without one the probe counts presses against `getChatMemberCount` − 1.
10. **Business:** live `getMe` on 2026-11-23 returned `can_connect_to_business: false`. Business Mode has to be switched on in @BotFather before `probe:business` can receive anything.
11. **Even Hub SDK** on npm is 0.0.16 (2026-09-24). The docs still say 0.0.14, and the `minimal` template pins 0.0.10.

## Status

| Function | Confirmed by | Status |
|---|---|---|
| Token from the vault, `getMe` / `BotFullInfo` | live 2026-11-23T19:31:41Z (`@SaidDoneBot`, id 1234567890) + tests | ✅ |
| Widget: send "before", change to "Mike is picking up Ronan ✓" | tests (fake Bot API) + widget script run in a sandbox + browser preview | ⏳ live |
| Widget: tap inside the card, first wins, all cards change | tests | ⏳ live |
| botinvite / `?start=` / `write_access_allowed.inviter` | tests | ⏳ live |
| Buttons + ephemeral reply to the presser | tests | ⏳ live |
| Group "Got it" count | tests | ⏳ live |
| Live location → distance, ETA, lens lines | tests | ⏳ live |
| `date_time` entity | tests | ⏳ live |
| Business updates (print only) | tests | ⏳ live, needs Business Mode in @BotFather |
| Glasses app (lines from the server, tap, double-tap exit) | `tsc` + `vite build` | ⏳ simulator / G2 |

## Dependencies

| Package | Where | Why |
|---|---|---|
| `typescript` 5.9.3 | root, glasses (dev) | type checking |
| `vitest` 5.1.0 | root (dev) | tests |
| `@types/node` 22.20.5 | root (dev) | Node types for Node 22 |
| `@evenrealities/even_hub_sdk` 0.0.16 | glasses | the G2 bridge (display, input) |
| `vite` 5.4.21 | glasses (dev) | dev server and bundle, as in the official template |
| `@evenrealities/evenhub-cli` 0.2.0, `@evenrealities/evenhub-simulator` 0.9.5 | glasses (dev) | QR sideload, `.ehpk` packing, simulator. Installed locally, as in the template |

The server has no runtime dependencies: it uses Node's built-in `fetch`, `http`, `zlib` and `child_process`.

## What existed before 23.11

Nothing except open-source libraries: the packages above (all published before 23.11.2026) and the Even Realities `evenhub-templates/minimal` template (MIT, commit 8cb0135 of 2026-08-07) that `glasses/` is based on. The repository was created on 2026-11-23, and all code here was written from that day on.
