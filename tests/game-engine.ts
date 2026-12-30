import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { scanClips } from '../server/clips.js';
import { GameEngine } from '../server/game.js';
import { GAME_CONFIG } from '../shared/config.js';
import type { HostGameState, PublicPlayer } from '../shared/types.js';

const clips = scanClips(resolve(process.cwd(), 'data/videos')).filter((clip) => !clip.isBonus);
assert.ok(clips.length >= 5, 'expected at least five valid clips');
assert.ok(clips.every((clip) => clip.playerName && clip.pauseAt > 0), 'clip metadata should be parsed');

const oneRound = new GameEngine(clips, () => {}, true);
const solo = oneRound.joinPlayer('one-round-controller-token-001', 'Solo');
assert.ok(solo.ok);
assert.equal(oneRound.setRoundCount(1).ok, true, 'one regular round can be selected');
assert.equal(oneRound.setRoundCount(2).ok, false, 'unlisted round counts remain invalid');
assert.equal(oneRound.startGame().ok, true);
assert.equal(oneRound.hostState('test').totalRounds, 1);
oneRound.devAdvance(); oneRound.devAdvance();
assert.equal(oneRound.hostState('test').waitingForPlayerName, 'Solo', 'a solo player is the only pending voter');
const firstClip = clips.find((clip) => clip.id === oneRound.hostState('test').currentClip?.id);
assert.ok(firstClip);
assert.equal(oneRound.castVote(solo.player.id, firstClip.outcome).ok, true);
assert.equal(oneRound.hostState('test').waitingForPlayerName, null, 'the final vote clears the prompt');
oneRound.devAdvance(); oneRound.devAdvance(); oneRound.devAdvance();
assert.equal(oneRound.playerState(solo.player.id).player?.score, 1);
oneRound.devAdvance();
assert.equal(oneRound.getPhase(), 'GAME_OVER', 'a one-round game ends after its only result');
oneRound.returnToLobby();

const voting = new GameEngine([clips[0]], () => {}, true);
const voters = ['Alex', 'Casey', 'Drew'].map((name) => {
  const joined = voting.joinPlayer(`voting-controller-token-${name}`, name);
  assert.ok(joined.ok);
  return joined.player;
});
assert.ok(voting.startGame().ok);
voting.devAdvance();
voting.devAdvance();
assert.equal(voting.hostState('test').waitingForPlayerName, null);
assert.ok(voting.castVote(voters[0].id, 'goal').ok);
assert.equal(voting.hostState('test').waitingForPlayerName, null, 'two players still need to vote');
voting.disconnectPlayer(voters[1].id);
assert.equal(voting.hostState('test').waitingForPlayerName, 'Drew', 'offline players are excluded');
voting.reconnect('voting-controller-token-Casey');
assert.equal(voting.hostState('test').waitingForPlayerName, null, 'a reconnect can bring the pending count back to two');
assert.ok(voting.castVote(voters[2].id, 'no_goal').ok);
const waiting = voting.hostState('test');
assert.deepEqual([waiting.voteCount, waiting.eligibleVoteCount, waiting.waitingForPlayerName], [2, 3, 'Casey']);
assert.equal(waiting.reveal, null);
assert.equal('waitingForPlayerName' in voting.playerState(voters[0].id), false);
voting.devAdvance();
assert.equal(voting.hostState('test').waitingForPlayerName, null, 'an expired vote no longer has a prompt');
voting.returnToLobby();

let changes = 0;
const engine = new GameEngine(clips, () => { changes += 1; }, true);
const first = engine.joinPlayer('persistent-controller-token-00001', 'Alex');
assert.equal(first.ok, true);
if (!first.ok) throw new Error('initial player should join');
assert.equal(first.player.avatar.pattern, 'solid', 'players start with a solid shirt');
const second = engine.joinPlayer('persistent-controller-token-00002', 'alex');
assert.equal(second.ok, false, 'names are unique case-insensitively');
assert.equal(engine.setRoundCount(5).ok, true);
assert.equal(engine.startGame().ok, true);

for (let index = 0; index < 5; index += 1) {
  let state: HostGameState = engine.hostState('http://example.local/');
  assert.equal(state.phase, 'COUNTDOWN');
  assert.ok(state.currentClip);
  assert.equal(engine.canReact(first.player.id), false, 'reactions are closed before the reveal');
  assert.deepEqual(Object.keys(state.currentClip!), ['id', 'playerName', 'pauseAt', 'videoUrl', 'isBonus'], 'client clip shape contains no outcome or filename');
  assert.equal(engine.castVote(first.player.id, 'goal').ok, false, 'votes are rejected before voting opens');

  engine.devAdvance(); // COUNTDOWN → VIDEO_PLAYING
  assert.equal(engine.hostState('http://example.local/').phase, 'VIDEO_PLAYING');
  engine.devAdvance(); // VIDEO_PLAYING → VOTING
  assert.equal(engine.hostState('http://example.local/').phase, 'VOTING');
  assert.equal(engine.castVote(first.player.id, index % 2 ? 'no_goal' : 'goal').ok, true);
  assert.equal(engine.castVote(first.player.id, 'goal').ok, false, 'first vote is final');
  state = engine.hostState('http://example.local/');
  assert.equal(state.phase, 'VOTE_REVEAL', 'voting ends early when all connected players vote');
  assert.equal(state.result, null, 'the outcome stays hidden through the vote reveal');

  engine.devAdvance(); // VOTE_REVEAL → VIDEO_FADE_IN
  assert.equal(engine.hostState('http://example.local/').phase, 'VIDEO_FADE_IN');
  assert.equal(engine.hostState('http://example.local/').result, null, 'the outcome stays hidden during the fade');
  assert.equal(engine.hostVideoEnded(state.currentClip!.id).ok, false, 'a replay cannot score during the fade');
  assert.equal(engine.canReact(first.player.id), false, 'reactions remain closed during the fade');
  engine.devAdvance(); // VIDEO_FADE_IN → VIDEO_RESUMING
  assert.equal(engine.hostState('http://example.local/').phase, 'VIDEO_RESUMING');
  assert.equal(engine.canReact(first.player.id), true, 'reactions open while the video resumes');
  if (index === 0) {
    engine.togglePause();
    assert.equal(engine.canReact(first.player.id), false, 'reactions are unavailable while paused');
    engine.togglePause();
  }
  engine.devAdvance(); // VIDEO_RESUMING → ROUND_RESULT / scores
  state = engine.hostState('http://example.local/');
  assert.equal(state.phase, 'ROUND_RESULT');
  assert.equal(engine.canReact(first.player.id), true, 'reactions remain open for results');
  assert.ok(state.result, 'outcome is visible only after replay ends');
  const playerAfterRound: PublicPlayer | null = engine.playerState(first.player.id).player;
  assert.ok(playerAfterRound);
  assert.equal(playerAfterRound.score, playerAfterRound.correct, 'a correct answer is worth exactly one point');
  assert.ok(playerAfterRound.score <= index + 1);
  engine.devAdvance(); // ROUND_RESULT → LEADERBOARD, or awards after the last round
  if (index < 4) {
    assert.equal(engine.hostState('http://example.local/').phase, 'LEADERBOARD');
    assert.equal(engine.canReact(first.player.id), true, 'reactions remain open on the table');
    engine.devAdvance();
  } else {
    assert.equal(engine.hostState('http://example.local/').phase, 'GAME_OVER', 'game over precedes the awards');
  }
}

assert.equal(engine.hostState('http://example.local/').phase, 'GAME_OVER');
engine.devAdvance();
assert.equal(engine.canReact(first.player.id), false, 'reactions close for awards');
assert.equal(engine.hostState('http://example.local/').award?.kind, 'RELEGATED');
assert.equal(engine.togglePause().paused, true);
const pausedRemaining = engine.hostState('http://example.local/').awardRemainingMs;
assert.ok(pausedRemaining !== null && pausedRemaining > 0);
assert.equal(engine.skipLeaderboard().ok, false, 'paused awards cannot be advanced');
assert.equal(engine.previousAward().ok, false, 'paused awards cannot be rewound');
assert.equal(engine.togglePause().paused, false);
assert.ok(engine.hostState('http://example.local/').awardDeadlineAt);
assert.equal(engine.skipLeaderboard().ok, true);
assert.equal(engine.hostState('http://example.local/').award?.kind, 'HOT_STREAK');
engine.devAdvance();
assert.equal(engine.hostState('http://example.local/').award?.kind, 'CLAIRVOYENT');
engine.devAdvance();
assert.equal(engine.hostState('http://example.local/').phase, 'FINAL_RESULTS');
assert.equal(engine.hostState('http://example.local/').finalRevealComplete, false);
assert.equal(engine.playAgain().ok, false, 'play again waits for the final reveal');
await new Promise((resolve) => setTimeout(resolve, GAME_CONFIG.finalRevealLeadMs + 150));
assert.equal(engine.hostState('http://example.local/').finalRevealComplete, true);
const standings = engine.hostState('http://example.local/').players;
for (const previous of ['AWARD_CLAIRVOYENT', 'AWARD_HOT_STREAK', 'AWARD_RELEGATED', 'GAME_OVER']) {
  assert.equal(engine.previousAward().ok, true);
  const state = engine.hostState('http://example.local/');
  assert.equal(state.phase, previous);
  assert.deepEqual(state.players, standings);
  assert.equal(state.finalRevealStartedAt, null);
  assert.equal(state.finalRevealComplete, false);
  if (previous !== 'GAME_OVER') assert.ok(state.awardDeadlineAt! - Date.now() > state.voteDurationMs - 200);
}
assert.equal(engine.previousAward().ok, false, 'cannot return to the scored rounds');
engine.devAdvance();
for (let i = 0; i < 3; i++) assert.equal(engine.skipLeaderboard().ok, true);
assert.equal(engine.playAgain().ok, false, 'the new final reveal must finish first');
await new Promise((resolve) => setTimeout(resolve, GAME_CONFIG.finalRevealLeadMs + 150));
assert.equal(engine.playAgain().ok, true);
assert.equal(engine.hostState('http://example.local/').phase, 'COUNTDOWN');
assert.equal(engine.previousAward().ok, false, 'previous is unavailable during rounds');
assert.equal(engine.playerState(first.player.id).player?.score, 0, 'play again resets scores and preserves the player');
engine.returnToLobby();
assert.equal(engine.hostState('http://example.local/').phase, 'LOBBY');
assert.ok(changes > 20, 'state change notifications are produced across the match');
console.log('Server-authoritative game engine test passed.');

// Exercise the actual award timers rather than only manual advancement.
const timedEngine = new GameEngine([clips[0]], () => {}, true);
const timedPlayer = timedEngine.joinPlayer('timed-controller-token-00000001', 'Timer');
assert.ok(timedPlayer.ok);
assert.equal(timedEngine.setTiming({ voteSeconds: 5, leaderboardSeconds: 3 }).ok, true);
assert.equal(timedEngine.startGame().ok, true);
for (let step = 0; step < 7; step += 1) timedEngine.devAdvance();
assert.equal(timedEngine.getPhase(), 'GAME_OVER');
const gameOverState = timedEngine.hostState('http://example.local/');
const gameOverDuration = (gameOverState.gameOverDeadlineAt ?? 0) - Date.now();
assert.ok(gameOverDuration > gameOverState.leaderboardDurationMs - 200 && gameOverDuration <= gameOverState.leaderboardDurationMs, 'game over uses the selected table duration');
assert.equal(timedEngine.togglePause().paused, true);
const gameOverRemaining = timedEngine.hostState('http://example.local/').gameOverRemainingMs;
await new Promise((resolve) => setTimeout(resolve, 100));
assert.equal(timedEngine.hostState('http://example.local/').gameOverRemainingMs, gameOverRemaining, 'game over timer freezes during pause');
assert.equal(timedEngine.togglePause().paused, false);
timedEngine.devAdvance();
assert.equal(timedEngine.getPhase(), 'AWARD_RELEGATED');
function checkAwardDuration() {
  const { awardDeadlineAt, voteDurationMs } = timedEngine.hostState('http://example.local/');
  const duration = (awardDeadlineAt ?? 0) - Date.now();
  assert.ok(duration > voteDurationMs - 300 && duration <= voteDurationMs, 'award uses the selected voting duration');
}
checkAwardDuration();
await new Promise((resolve) => setTimeout(resolve, gameOverState.voteDurationMs + 150));
assert.equal(timedEngine.getPhase(), 'AWARD_HOT_STREAK', 'award advances automatically');
checkAwardDuration();
assert.equal(timedEngine.skipLeaderboard().ok, true);
assert.equal(timedEngine.getPhase(), 'AWARD_CLAIRVOYENT');
checkAwardDuration();
assert.equal(timedEngine.skipLeaderboard().ok, true);
assert.equal(timedEngine.getPhase(), 'FINAL_RESULTS', 'last award advances to the final table');
const finalState = timedEngine.playerState(timedPlayer.player.id);
assert.equal(finalState.finalRevealComplete, false);
assert.equal(finalState.finalRevealCompleteAt! - finalState.finalRevealStartedAt!, 2000, 'a single final row is revealed after two seconds');
await new Promise((resolve) => setTimeout(resolve, GAME_CONFIG.finalRevealLeadMs + 150));
assert.equal(timedEngine.playerState(timedPlayer.player.id).finalRevealComplete, true, 'phones are notified after the champion reveal');
timedEngine.returnToLobby();

const revealEngine = new GameEngine([clips[0]], () => {}, true);
const revealPlayers = ['One', 'Two', 'Three'].map((name, index) => revealEngine.joinPlayer(`final-reveal-session-token-${index}`, name));
assert.ok(revealPlayers.every((player) => player.ok));
assert.equal(revealEngine.startGame().ok, true);
for (let step = 0; step < 7; step += 1) revealEngine.devAdvance();
for (let step = 0; step < 4; step += 1) revealEngine.devAdvance();
const revealPlayer = revealPlayers[0];
if (!revealPlayer.ok) throw new Error('reveal player should join');
const multiFinal = revealEngine.playerState(revealPlayer.player.id);
assert.equal(multiFinal.phase, 'FINAL_RESULTS');
assert.equal(multiFinal.finalRevealCompleteAt! - multiFinal.finalRevealStartedAt!, 6000, 'three rows reveal over six seconds');
assert.equal(revealEngine.previousAward().ok, true, 'previous works mid-reveal');
const rewound = revealEngine.playerState(revealPlayer.player.id);
assert.equal(rewound.phase, 'AWARD_CLAIRVOYENT');
assert.equal(rewound.finalRevealCompleteAt, null);
revealEngine.returnToLobby();
console.log('Award timing and final reveal tests passed.');

// Exercise the server's real reveal hold and fade, including pausing midway.
const fadeEngine = new GameEngine([clips[0]], () => {}, true);
const fadePlayer = fadeEngine.joinPlayer('fade-controller-token-000000001', 'Fade');
assert.ok(fadePlayer.ok);
assert.equal(fadeEngine.startGame().ok, true);
fadeEngine.devAdvance();
fadeEngine.devAdvance();
assert.equal(fadeEngine.castVote(fadePlayer.player.id, 'goal').ok, true);
const revealStarted = Date.now();
const expectedHold = Math.max(GAME_CONFIG.voteRevealDurationMs, 500 + 500) + GAME_CONFIG.voteRevealExtraHoldMs;
await new Promise((resolve) => setTimeout(resolve, expectedHold - 200));
assert.equal(fadeEngine.getPhase(), 'VOTE_REVEAL', 'the votes remain visible for the extra hold');
await new Promise((resolve) => setTimeout(resolve, 300));
assert.equal(fadeEngine.getPhase(), 'VIDEO_FADE_IN', 'the frozen video begins to fade in after the hold');
const fadeState = fadeEngine.hostState('test');
assert.ok(fadeState.videoFadeDeadlineAt && fadeState.videoFadeDeadlineAt - revealStarted >= expectedHold + GAME_CONFIG.videoFadeDurationMs + GAME_CONFIG.videoFadeHoldMs - 100);
assert.equal(fadeEngine.togglePause().paused, true);
const fadeRemaining = fadeEngine.hostState('test').videoFadeRemainingMs;
await new Promise((resolve) => setTimeout(resolve, 150));
assert.equal(fadeEngine.hostState('test').videoFadeRemainingMs, fadeRemaining, 'fade freezes while paused');
assert.equal(fadeEngine.togglePause().paused, false);
await new Promise((resolve) => setTimeout(resolve, Math.max(0, (fadeRemaining ?? 0) - GAME_CONFIG.videoFadeHoldMs + 100)));
assert.equal(fadeEngine.getPhase(), 'VIDEO_FADE_IN', 'the frozen frame remains on screen after the fade finishes');
assert.ok((fadeEngine.hostState('test').videoFadeDeadlineAt ?? 0) - Date.now() > 0, 'the post-fade hold has time remaining');
await new Promise((resolve) => setTimeout(resolve, GAME_CONFIG.videoFadeHoldMs + 100));
assert.equal(fadeEngine.getPhase(), 'VIDEO_RESUMING', 'playback resumes only after the full fade and hold');
fadeEngine.returnToLobby();

const brokenFadeEngine = new GameEngine([clips[0]], () => {}, true);
const brokenFadePlayer = brokenFadeEngine.joinPlayer('broken-fade-token-00000000001', 'Broken');
assert.ok(brokenFadePlayer.ok);
assert.equal(brokenFadeEngine.startGame().ok, true);
brokenFadeEngine.devAdvance();
brokenFadeEngine.devAdvance();
assert.equal(brokenFadeEngine.castVote(brokenFadePlayer.player.id, 'goal').ok, true);
brokenFadeEngine.devAdvance();
assert.equal(brokenFadeEngine.hostVideoError(clips[0].id).ok, true, 'a broken video can be skipped during the fade');
assert.equal(brokenFadeEngine.playerState(brokenFadePlayer.player.id).player?.score, 0, 'a broken replay never scores');
brokenFadeEngine.returnToLobby();
console.log('Vote hold and replay fade timing tests passed.');
