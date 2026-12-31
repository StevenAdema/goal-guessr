# Goal Guessr

A football replay freezes just as the striker takes a shot. Everyone picks **Goal** or **No Goal** on their phone. The TV shows who went which way, then plays the rest of the clip.

Play with **1–15 people** on the same Wi-Fi. The host can play too. Once you've installed the game, you can play offline with your own clips.

[Screenshots](#screenshots) · [Playing guide](docs/playing.md) · [Technical guide](docs/technical.md)

## Set up the game

Install [Node.js](https://nodejs.org/) 20 or newer on the computer connected to the TV. Run these commands from the project folder to install the dependencies and create a folder for your clips.

```sh
npm install
mkdir -p data/videos
```

### Add your clips

Put your own MP4s in `data/videos/`. Each filename tells the game what happened, who took the shot and when to pause for votes.

| Filename | Round | Result | Freeze at |
| --- | --- | --- | --- |
| `g_salah_3.82.mp4` | Regular | Goal | 3.82 s |
| `m_van_persie_6.32.mp4` | Regular | No goal | 6.32 s |
| `b_g_rooney_4.15.mp4` | Bonus | Goal | 4.15 s |
| `b_m_saka_5.10.mp4` | Bonus | No goal | 5.10 s |

Start with `g_` for a goal or `m_` for a miss. Put `b_` in front for a double-points round. Use underscores for spaces in a name, so `van_persie` appears as **Van Persie**.

Pick a time in seconds from the start of the clip, just before you can tell whether the ball goes in. One regular clip is enough to try the game.

### Start a match

```sh
npm start
```

The server scans for clips at startup. Check the counts and any filename warnings in the terminal. If you change the clips, restart the server before everyone joins.

1. **On the TV**, open [localhost:3000/host](http://localhost:3000/host) in Chrome on the computer running the game.
2. **On each phone**, scan the TV's QR code or enter the **Player join URL** from the terminal. Pick a name and a shirt.
3. **In the lobby**, choose the number of rounds and select **Start Match**. For a quick test, choose **1** regular round and **0** bonus rounds.

Keep the terminal open during play. Use a trusted home network since anyone on it can access the clips. If phones can't join, check that everyone is on the same Wi-Fi. Guest networks often block connections between devices. See [Wi-Fi troubleshooting](docs/playing.md#troubleshooting) for more help.

## Match day

You have 10 seconds by default to make your call. Your first tap locks it in. Votes stay private until everyone has voted or time runs out. Once the replay resumes, you can **Cheer** or **Boo** from your phone.

A correct call earns **1 point**. Bonus rounds come last and are worth **2 points** each. With 15 regular rounds and 5 bonus rounds, a perfect score is **25**. After the awards, the final table counts up from last place. Tied players share a rank.

The [host controls](docs/playing.md#host-controls-and-replay) in the bottom right let you adjust the sound, pause play, skip a broken clip or go back to an award.

## Development

Use `npm run dev` for live reload or `GOAL_GUESSR_DEV=1 npm start` to add simulated players and step through a match from the host screen.

```sh
npm run typecheck
npm run test:game
npm run test:server
npm run build
```

Both tests need at least five regular clips. The [technical guide](docs/technical.md#development-and-checks) covers the test server and development ports. Game defaults live in [shared/config.ts](shared/config.ts).

## Screenshots

### On the TV

<p>
  <img src="docs/screenshots/lobby.webp" width="49%" alt="Lobby with a join code, match settings and 11 players in their chosen shirts">
  <img src="docs/screenshots/split.webp" width="49%" alt="Vote reveal with six players backing a goal and five calling no goal">
</p>
<p>
  <img src="docs/screenshots/bonus.webp" width="49%" alt="Double-points announcement before the bonus rounds">
  <img src="docs/screenshots/final.webp" width="49%" alt="Final league table with Maya crowned champion on 18 points">
</p>

### On your phone

<p>
  <img src="docs/screenshots/shirt.webp" width="32%" alt="Maya choosing a striped shirt in the waiting room">
  <img src="docs/screenshots/vote.webp" width="32%" alt="Voting screen with Goal and No Goal buttons">
  <img src="docs/screenshots/points.webp" width="32%" alt="Correct prediction with points earned and Cheer and Boo buttons">
</p>
