# GOAL GUESSR

GOAL GUESSR is a local, living-room football prediction party game. The television plays each replay; everyone else joins from a phone and decides whether the shot goes in.

No accounts, cloud service, or database are required. An internet connection is needed for the initial dependency installation, but not during play.

- [Player and host guide](docs/playing.md): preparing clips, joining, match settings, scoring, and troubleshooting.
- [Technical guide](docs/technical.md): architecture, game states, networking, session recovery, and development.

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

`npm start` builds the frontend and launches the server. At startup, the server prints the detected LAN address and the regular and bonus clip counts. Host controls are accepted only from the computer running the server; phones join as players. To use a different port, run `PORT=3001 npm start` and use the URLs printed in the terminal.

## Video names

Use this filename format (`b_` is optional):

```text
[b_]{outcome}_{player}_{pauseTimestamp}.mp4
```

Examples:

```text
g_salah_3.82.mp4
m_van_persie_6.32.mp4
g_bruno_fernandes_4.15.mp4
b_g_salah_3.82.mp4
b_m_van_persie_6.32.mp4
```

- `g` means the shot is a goal; `m` means no goal.
- Add `b_` before `g_` or `m_` for a double-points bonus clip. Bonus clips are not used in regular rounds.
- The final number is the point in seconds where playback freezes for voting. It must be greater than zero and before the end of the video.
- Player names may contain underscores and are displayed nicely (`van_persie` becomes `Van Persie`).
- Invalid filenames are ignored and reported at startup.

The host browser receives an opaque video URL with HTTP range support; the player controller receives game state and does not request video. The video endpoint is intended for a trusted home network and is not an authenticated media service.

## Playing

In the lobby, choose 5, 10, 15, 20, or all available regular replays, plus 0–5 available bonus clips. The defaults are all regular clips and no bonus clips. Bonus clips are additional rounds played at the end. The game selects as even a goal/miss mix across the whole match as the library and selected counts allow, then shuffles each group without replacement.

The host can adjust the voting and table durations. Before the bonus rounds, a double-points introduction lasts for the chosen voting duration. Phones have 10 seconds by default to lock one prediction; votes stay private until the split-screen reveal. Correct predictions earn one point in regular rounds and two in bonus rounds. Accuracy is correct predictions divided by completed rounds, including missed votes, regardless of points. Ties share their ranking.

During the resumed clip, round result, and leaderboard, players can tap **CHEER** or **BOO** as often as they like. Small, silent icons rise briefly on the TV.

After the last round, a Game Over screen lasts for the selected table duration. Relegated, Hot Streak, and Clairvoyent awards then each appear for the selected voting duration. The final table reveals from the bottom up at two seconds per row. See the [playing guide](docs/playing.md#awards-and-final-results) for how the awards are chosen.

TV host controls sit discreetly at the bottom-right:

- mute / volume and fullscreen
- pause/resume
- skip a broken clip
- skip the leaderboard or an award screen
- go back one screen from an award or the final table
- return to lobby (with confirmation during an active match)

Host audio is synthesized locally with the Web Audio API. The first Start Match interaction unlocks sound in browsers that require a user gesture.

## Development mode

To reveal local test controls on the host display:

```sh
GOAL_GUESSR_DEV=1 npm start
```

The red `DEV` strip can add simulated players and manually advance every game state. Simulated players vote at randomized realistic intervals. It is off during a normal `npm start`.

## Verification commands

```sh
npm run typecheck
npm run test:game
npm run build
```

`test:game` exercises the server-authoritative state machine, clip balancing, bonus scoring, accuracy, awards, Play Again, and lobby reset. It requires at least five correctly named regular clips in `data/videos/`.

For a full local Socket.IO integration test on a normal Mac terminal, run:

```sh
npm run test:server
```

The integration test starts its own server on port `3199`, requires at least five regular clips, and also checks a bonus round when a bonus clip is available. These automated checks do not play the videos in a browser; try the clips on the host display before a game.

## Wi-Fi troubleshooting

- Keep the Mac and phones on the same non-guest Wi-Fi. Guest networks often block device-to-device traffic.
- Use the exact LAN URL printed by the server. Do not use `localhost` on a phone—there it means the phone itself.
- If the printed address is on the wrong network adapter, disconnect unused VPNs/adapters, restart the server, and use the new address.
- If macOS asks about incoming network connections, allow Node.js. Also check that a firewall is not blocking the selected port (default `3000`).
- While the server remains running, a phone can refresh or momentarily lose Wi-Fi: its local session token restores its username, score, and locked vote when it reconnects.
- If a clip cannot buffer, has an invalid duration, or fails before its configured pause point, the host skips it without awarding points or crashing the match.

## Project layout

```text
src/             React TV display, mobile controller, styling, audio
server/          Express, Socket.IO, clip scanner, authoritative game engine
shared/          game configuration and shared view types
data/videos/     your original local MP4 clips
tests/           state-machine and Socket.IO smoke tests
docs/            player and technical guides
```

Default timings, player limits, the bonus multiplier, and regular round options are in `shared/config.ts`. The selectable voting and table durations are listed in the host interface and validated by the server.
