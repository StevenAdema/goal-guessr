# Playing GOAL GUESSR

One computer connected to a TV hosts the game. Everyone joins on a phone and predicts whether each football shot will be a goal. The host can also join as a player on their own phone.

## What you need

- A Mac with Node.js 20 or newer and Chrome, connected to a television.
- One to 15 players with phones using Safari or Chrome.
- The Mac and phones on the same home Wi-Fi network.
- MP4 clips in the project's `data/videos/` folder.

An internet connection is needed to install dependencies, but not to play after installation. Keep the computer awake and the terminal running during the match.

## Install and start

Open Terminal in the project folder and run:

```sh
npm install
npm start
```

On the Mac, open `http://localhost:3000/host` in Chrome and move it to the TV. The terminal also prints a player join URL and the number of clips found. If you use a custom `PORT`, use the URLs printed in the terminal instead.

Players scan the QR code on the TV or type the displayed address into their phone browser. They choose a unique name of 1–16 characters. Names are not case-sensitive; leading and trailing spaces are removed. In the waiting room, choose a solid shirt and its color, or stripes and both colors. Shirts can be changed until the match starts. Select **GO BACK** to leave the lobby and choose a different name. The host can also remove a player; one connected player is enough to start.

## Add or change clips

Copy your MP4 files into `data/videos/`. Name each file using this format, with an optional `b_` prefix for bonus clips:

```text
[b_]{outcome}_{player}_{pauseTimestamp}.mp4
```

Examples:

```text
g_salah_3.82.mp4
m_ronaldo_5.21.mp4
m_van_persie_6.32.mp4
b_g_salah_3.82.mp4
b_m_van_persie_6.32.mp4
```

- Use `g` for a goal and `m` for no goal.
- Prefix the name with `b_` for a double-points bonus clip: use `b_g_` for a goal or `b_m_` for a miss. Bonus clips are selected separately from regular clips.
- Use the shooter's name in the middle. Underscores become spaces: `van_persie` appears as **Van Persie**.
- The last number is the pause position in seconds from the start of the clip. For example, `3.82` means 3.82 seconds. It must be greater than zero and before the video ends. Choose a point just before the outcome becomes clear.
- Keep the `.mp4` extension. Files with names that do not match the format are ignored and listed as warnings in the terminal.

The game scans the folder when the server starts. After adding, removing, or renaming clips, stop the server with **Control-C** in Terminal and run `npm start` again. Restarting clears the current game and players, so do this before everyone joins. Check the printed clip count before starting a match.

## Run a match

1. In the TV lobby, choose 1, 5, 10, 15, 20, or **All** regular clips, and select 0–5 bonus clips. To play exactly one round, select **1** and leave bonus rounds at **0**. The defaults are **All** regular clips and zero bonus clips. Choices requiring more clips than are available are disabled.
2. Choose **Voting** time (5, 10, 15, 20, or 30 seconds) and **Table** time (3, 5, 7, 10, or 15 seconds). The defaults are 10 and 7 seconds respectively. Select **Start Match**. New players cannot join until the lobby reopens, but existing players can reconnect.
3. Watch the TV. After the clip freezes, tap **GOAL** or **NO GOAL** on your phone. Your first choice is final. When one connected player still needs to vote, their name appears below the vote count. Voting ends when everyone connected has voted or the timer runs out. The TV reveals the room's choices, then fades back to the frozen clip and holds it briefly before playing the answer.
4. During the resumed video, the round result, and the table, tap **CHEER** or **BOO** on your phone as often as you like. A silent icon for each tap rises briefly on the TV. Between rounds, look below the table for a list of changes in position. The TV shows up to three notes at a time and cycles through the pages automatically. The host can select **NEXT** to advance sooner.
5. If bonus clips were selected, a double-points screen appears before the first one. It lasts for the selected voting time and shows a draining progress bar. The bonus clips then play after the regular clips.
6. After the final round, a ball bounces across the Game Over screen for the selected table duration. The awards begin when the ball leaves the right edge. The final table then reveals from bottom to top at two seconds per row. The champion or tied champions appear as the top row is revealed.

Bonus rounds are additional: for example, selecting 10 regular and 3 bonus clips makes a 13-round match. The game balances goals and misses across the entire selection as closely as the available clips permit, then shuffles without repeating a clip.

## Points and accuracy

- A correct regular prediction earns **1 point**; a correct bonus prediction earns **2 points**. Wrong and missed predictions earn zero.
- Accuracy is the number of correct predictions divided by completed rounds, including wrong and missed predictions. Bonus points do not count as extra correct predictions. For example, one correct bonus prediction after nine incorrect regular predictions is **2 points and 10% accuracy**.
- The maximum possible score includes two points per bonus clip. A skipped clip does not count as a completed round and reduces the maximum possible score.
- Players with equal points share a position in the table. Its **MISSED** column includes both incorrect and missed predictions.

## Awards and final results

The bouncing ball crosses the screen once per award. Each award lasts as long as the selected voting time unless the host skips it.

- **Relegated:** the lowest score. Players tied for the lowest score share the award.
- **Hot Streak:** the longest run of consecutive correct predictions. Wrong or missed predictions break the streak; players with the same longest streak share the award.
- **Clairvoyent** rewards players who correctly predicted a shot when most voters disagreed.

For Clairvoyent, only votes cast count. A round qualifies when at least one player was right and more players were wrong. A single correct pick takes priority, so one against seven beats two against six. If several rounds had just one correct voter, the screen shows all those calls together with the player, round number and shot.

Otherwise, the round with the most wrong votes per correct vote wins. If two rounds have the same ratio, the earlier round wins. Everyone who called the winning shot correctly shares the award. If no round qualifies, the screen shows no award.

On the final table, the top two rows are labelled Promoted and the bottom two Relegated. Tied scores are ordered by player name for these row-based labels, while all players tied for first remain champions. With fewer than four players, the promotion rows take priority where the zones overlap. The separate Relegated award above is shared by all players tied for the lowest score.

## Host controls and replay

Use **Previous** on an award or the final table to go back one screen. From the first award, it returns to Game Over. Each award gets its full time again, and returning to the final table restarts the reveal. Scores stay the same. Resume a paused award before using **Previous** or **Next**.

The host's controls are at the bottom-right of the TV screen. They include volume and mute, fullscreen, pause/resume, skip clip, skip table or award, and return to lobby. Returning to the lobby during a match requires confirmation and resets scores. **Play Again** keeps the players and selected round settings, resets their scores, and reshuffles the clips.

## Troubleshooting

- **A phone can't connect:** Check that it and the Mac are on the same non-guest Wi-Fi. Guest networks and some routers block connections between devices. Use the player URL from the TV or terminal; `localhost` on a phone refers to the phone, not the Mac.
- **The port is already in use:** Stop the other server or start the game with `PORT=3001 npm start`, then use the host and player URLs printed in the terminal.
- **The QR code has the wrong address:** Disconnect an unused VPN or network adapter, restart the server, and check the printed URL. The server chooses the first available non-internal IPv4 address.
- **macOS blocks connections:** Allow incoming connections for Node.js if prompted, and check the firewall for the server port (normally 3000).
- **A player disconnects:** Reopen or refresh the controller in the same browser. Its saved session can recover the player while the server remains running. A server restart clears the match.
- **A clip fails or won't load:** Use the host's skip control. Check that the MP4 plays in Chrome and that its filename and pause time are valid, then restart the server after making changes. If the host browser displays **PLAY CLIP**, click it to allow playback.
- **No sound:** Check the TV/computer output, host mute and volume controls, and click **Start Match** on the host display to allow browser audio.
- **Clip audio sounds distorted or echoey:** Close extra host tabs, check the Mac and TV audio output settings, and compare the original MP4 in Chrome. Only the most recently opened host display plays audio; the others are muted to prevent overlapping playback. The game does not alter the clip's audio.
