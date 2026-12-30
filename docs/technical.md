# GOAL GUESSR technical guide

GOAL GUESSR is a local multiplayer web application. A Node.js process serves the built React application, local MP4 files, and a Socket.IO server. The host uses the television display at `/host`; players use the controller at `/` on the same network. Game data is held in memory, so restarting the server clears the lobby, player records, scores, and match. A browser may still retain its saved username and session token.

## Project structure

| Path | Responsibility |
| --- | --- |
| `server/index.ts` | Express routes, local network address detection, host access checks, and Socket.IO event handling. |
| `server/game.ts` | Authoritative game state, player records, votes, scoring, timers, and transitions. |
| `server/clips.ts` | Scans and parses the video library at startup. |
| `server/clip-selection.ts` | Selects a balanced goal/miss mix across regular and bonus clips, without replacement. |
| `server/awards.ts` | Calculates the recipients and details for the three end-of-match awards. |
| `shared/config.ts` | Defaults for port, player limit, timing, and round options; shared avatar types. |
| `shared/types.ts` | Host and player state sent to clients. |
| `src/HostApp.tsx` | TV interface, video playback, and host controls. |
| `src/PlayerApp.tsx` | Phone join flow, shirt selection, voting, and personal results. |
| `src/ui.tsx`, `src/index.css` | Shared interface components, icons, avatars, and styling. |
| `src/lib/audio.ts`, `src/lib/helpers.ts` | Host-side Web Audio effects, browser session tokens, and display timers. |
| `data/videos/` | Locally supplied MP4 files; originals are not modified. |
| `data/images/` | Coach portraits bundled into the award screens by the frontend build. |
| `tests/` | Game-engine and Socket.IO smoke tests. |
| `docs/playing.md` | Player and host instructions, including clip naming and troubleshooting. |

The frontend uses React, TypeScript, Vite, Tailwind CSS, and Motion. Express and Socket.IO run on the Node server. Fonts are installed as local npm dependencies and bundled during the build.

The award screens use `relegated_poch.png`, `hot_streak_pep.png`, and `clairvoyent_jose.png` from `data/images/`. Vite bundles these local images for offline use; rebuild the frontend after replacing them.

## Startup and network

`npm start` runs the Vite production build and then starts `server/index.ts` with `tsx`. Express serves the build from `dist/` and listens on all interfaces, on port `3000` by default. Set `PORT` before starting to use a different port. The server selects the first non-internal IPv4 address it finds for the printed player URL and the host's QR code; on a machine with multiple interfaces, that address might not be the desired Wi-Fi address.

The server scans `data/videos/` once at startup. Each valid filename supplies its outcome, player name, and pause time. Regular clips use `g_player_time.mp4` or `m_player_time.mp4`; bonus clips have an additional leading `b_` (for example `b_g_van_persie_3.82.mp4`). The parser uses the outcome segment and the final timestamp, leaving the middle segments for the player name. Invalid filenames are logged and ignored. Restart the server after adding or renaming files.

The host selects the regular-round count and 0–5 available bonus clips. The defaults are all regular clips and no bonus clips. The selection algorithm keeps these quotas fixed, chooses the most even combined goal/miss split possible, then shuffles each group without replacement. When several selections achieve the same overall balance, it prefers a more even split within each group. The bonus group follows the regular group.

Each clip is given a random opaque ID at startup. Express serves it at `/api/video/:id` and supports byte-range requests. Host state contains the clip URL, display name, and pause time, but not its filename or outcome before the result. Player state does not contain a video URL or other players' votes. The video endpoint itself is not an authenticated media service; the design assumes a trusted home network and opaque URLs should not be treated as access control.

Clip audio plays directly through the host's HTML video element without Web Audio processing. The host volume control applies to each newly loaded video. If multiple host displays are open, only the most recently registered host outputs audio; another connected host resumes audio ownership if the active one disconnects. Synthesized interface sounds follow the same ownership and mute settings.

Host registration requires a server-generated token from `/api/host-token` and a connection originating from a loopback or local IPv4 address on the server computer. Host socket events are checked against the registered role. This is intended for local party play, not deployment to an untrusted network.

## State and round flow

`GameEngine` owns players, scores, selected clips, votes, deadlines, and the current phase. Socket handlers identify a player's or host's role before passing actions to the engine. On changes, the server sends separate host and player views to connected sockets.

Each round follows this sequence:

1. `LOBBY`: players join, customise shirts, and the host sets rounds and timing. The game locks out new players when it starts; existing sessions can reconnect.
2. `COUNTDOWN`: the host loads the clip and signals when it can play; the server starts the countdown.
3. `VIDEO_PLAYING`: the host plays the first portion and pauses at the filename's timestamp. The browser uses `requestVideoFrameCallback` where available, with a frame-loop fallback, and reports the pause to the server.
4. `VOTING`: the server sets the deadline. Each connected player can submit one final prediction. Voting closes when all currently connected players have voted or the timer expires.
5. `VOTE_REVEAL`: the host sees the split, but not the correct outcome. The server holds the completed reveal for an additional second.
6. `VIDEO_FADE_IN`: the vote graphic fades away over 1.5 seconds, exposing the still-paused clip, which stays fully visible for another 0.5 seconds. This timer can be paused and resumes with the remaining duration.
7. `VIDEO_RESUMING`: only after the fade and hold finish, the host plays the remainder and reports its end.
8. `ROUND_RESULT`: the engine scores once, awarding one point per correct regular prediction or two for a correct bonus prediction. Wrong and missed votes earn zero. Correct predictions are counted separately from points, so bonus scoring does not inflate accuracy.
9. `LEADERBOARD`: after each non-final round, ranks and movement are displayed until the table timer expires or the host skips it. Movement notes compare every player's previous and current shared rank, including newly formed ties. The progress bar uses the same deadline. Scores tie using shared competition ranks.

If bonus clips are selected, `BONUS_INTRO` appears once before the first bonus round. It lasts for the selected voting duration, can be paused, and displays a draining progress bar. After the final round the game proceeds directly to the awards:

10. `GAME_OVER` displays for the selected table duration. `AWARD_RELEGATED`, `AWARD_HOT_STREAK`, and `AWARD_CLAIRVOYENT` then each display for the selected voting duration. The host can pause or skip awards. From an award or the final table, `host:previous-award` returns to the preceding screen with a fresh timer and preserves scores and round history.
11. `FINAL_RESULTS`: the table is revealed from bottom to top using a server-provided start time, with one row every two seconds. The first two rows are Promoted and the bottom two Relegated, using alphabetical order for tied scores; promotion takes priority if the zones overlap. All players tied for first remain champions. Once the top row is revealed, the server notifies clients and the champion presentation and controls appear. Play Again preserves players and round settings, resets scores, and reshuffles clips; Return to Lobby resets the match.

Accuracy is `correct / (correct + incorrect + missed)`, rounded for display. A correct bonus prediction increments `correct` once while adding two points. The maximum possible score includes the extra point for each bonus round and is reduced when a clip is skipped; skipped clips do not add a scored round or award history.

`server/awards.ts` calculates recipients from completed rounds. Lowest-score ties share Relegated. The longest run of consecutive correct predictions determines Hot Streak. Clairvoyent requires at least one correct vote and more incorrect than correct votes. All qualifying solo calls take priority and appear together in round order. With no solo calls, the first round with the highest ratio of incorrect to correct votes wins, and all its correct voters share the award. Missed votes and skipped rounds do not count toward that ratio.

The server tracks a scheduled timer and deadline for timed phases. Pausing preserves the timer's remaining duration and resuming schedules it again. Clients calculate countdown displays from the server's deadline and their local clocks; the server enforces voting deadlines. The default timings, player limits, regular round options, and bonus multiplier live in `shared/config.ts`. The selectable voting and table durations are listed in `src/HostApp.tsx` and validated in `server/game.ts`. A broken clip can be skipped, and the host reports load errors or a pause time outside the video duration to the server.

Connected players can send `cheer` and `boo` reactions during `VIDEO_RESUMING`, `ROUND_RESULT`, and `LEADERBOARD` while the game is not paused. The server validates the player role, phase, and reaction value, then forwards each event only to host displays. Reactions are transient, do not affect scores, and produce no sound; the host animates and removes each icon after it fades.

## Sessions and recovery

The phone stores a random session token and username in `localStorage`. Socket.IO reconnects automatically and sends that token to recover the corresponding in-memory player record, including score, shirt, and current vote. Disconnected players retain their record for the lifetime of the server process and do not hold up early vote closure. New players cannot join after a game starts, although existing sessions can reconnect. The `goal-panic-session-token` and `goal-panic-username` storage keys retain their earlier names so existing browser sessions survive the rename to GOAL GUESSR.

The host also reconnects and receives the current state after refresh. Playback and buffering are controlled by the host browser, so a refresh during video playback may require host intervention; test recovery with the actual clips before a game night. The phone attempts a screen wake lock where the browser and origin support it.

## Development and checks

```sh
npm install
npm run dev          # Vite on port 5173; backend on port 3000
npm run typecheck
npm run test:game    # in-process game-engine checks
npm run test:server  # local HTTP/Socket.IO smoke test
npm run build
```

The Vite development server proxies API and Socket.IO requests to port 3000. For simulated players and manual state advancement, start the production server with `GOAL_GUESSR_DEV=1 npm start`. The previous `GOAL_PANIC_DEV=1` flag also works for compatibility. These controls are intended for local testing.

Both `test:game` and `test:server` require at least five validly named regular clips in `data/videos/`. The integration test starts its own server on port `3199`, checks HTTP range requests and the Socket.IO match flow, and tests bonus-round integration if a bonus clip is available. It needs permission to bind and connect to a local port. Neither test checks actual browser playback or audio; verify those using the host display and the intended clips.
