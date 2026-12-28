# GOAL PANIC!

GOAL PANIC! is a local, living-room football prediction party game. The television plays each replay; everyone else joins from a phone and decides whether the shot goes in.

No accounts, internet connection, cloud service, or database is used while playing.

## Start a match

1. Install Node.js 20 or newer.
2. Put your MP4 clips in `data/videos/`.
3. In this project folder, run:

   ```sh
   npm install
   npm start
   ```

4. On the Mac connected to the television, open the host display shown in the terminal—normally:

   ```text
   http://localhost:3000/host
   ```

5. Players scan the QR code, or enter the terminal's **Player join URL** on a phone connected to the same Wi-Fi.

The server prints the detected LAN address and the number of clips it found every time it starts. Host controls are accepted only from the computer running the server (loopback or its own LAN interface); phones cannot become hosts.

## Video names

Use this exact filename format:

```text
{outcome}_{player}_{pauseTimestamp}.mp4
```

Examples:

```text
g_salah_3.82.mp4
m_van_persie_6.32.mp4
g_bruno_fernandes_4.15.mp4
```

- `g` means the shot is a goal; `m` means no goal.
- The final number is the point in seconds where playback freezes for voting.
- Player names may contain underscores and are displayed nicely (`van_persie` becomes `Van Persie`).
- Invalid filenames are ignored and reported at startup.

Clips never leave the host display: the server sends the TV an opaque video URL with HTTP range support, and phone controllers only receive game state.

## Playing

In the lobby, choose 5, 10, 15, 20, or all available replays. The game shuffles clips without replacement, waits for the TV to buffer each clip, counts down, then freezes at its configured timestamp.

Phones have 10 seconds to lock one prediction. Votes stay private until the split-screen reveal. Correct predictions earn exactly one point. The table appears after every round, and ties share their ranking.

TV host controls sit discreetly at the bottom-right:

- mute / volume and fullscreen
- pause/resume
- skip a broken clip
- skip the leaderboard
- return to lobby (with confirmation during an active match)

Host audio is synthesized locally with the Web Audio API. The first Start Match interaction unlocks sound in browsers that require a user gesture.

## Development mode

To reveal local test controls on the host display:

```sh
GOAL_PANIC_DEV=1 npm start
```

The red `DEV` strip can add simulated players and manually advance every game state. Simulated players vote at randomized realistic intervals. It is off during a normal `npm start`.

## Verification commands

```sh
npm run typecheck
npm run test:game
npm run build
```

`test:game` exercises the server-authoritative state machine: parsed clips, hidden outcomes, early vote closure, duplicate-vote protection, scoring, five complete rounds, Play Again, and lobby reset.

For a full local Socket.IO integration test on a normal Mac terminal, run:

```sh
npm run test:server
```

## Wi-Fi troubleshooting

- Keep the Mac and phones on the same non-guest Wi-Fi. Guest networks often block device-to-device traffic.
- Use the exact LAN URL printed by the server. Do not use `localhost` on a phone—there it means the phone itself.
- If the printed address is on the wrong network adapter, disconnect unused VPNs/adapters, restart the server, and use the new address.
- If macOS asks about incoming network connections, allow Node.js. Also check that a firewall is not blocking the selected port (default `3000`).
- A phone can refresh or momentarily lose Wi-Fi: its local session token restores its username, score, and locked vote when it reconnects.
- If a clip cannot buffer, has an invalid duration, or fails before its configured pause point, the host skips it without awarding points or crashing the match.

## Project layout

```text
src/             React TV display, mobile controller, styling, audio
server/          Express, Socket.IO, clip scanner, authoritative game engine
shared/          game configuration and shared view types
data/videos/     your original local MP4 clips
tests/           state-machine and Socket.IO smoke tests
```

Timing, player limits, round options, and durations are centralized in `shared/config.ts`.
