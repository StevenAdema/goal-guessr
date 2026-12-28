import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { scanClips } from '../server/clips.js';
import { GameEngine } from '../server/game.js';
import { GAME_CONFIG } from '../shared/config.js';
import type { HostGameState, PublicPlayer } from '../shared/types.js';

const clips = scanClips(resolve(process.cwd(), 'data/videos')).filter((clip) => !clip.isBonus);
assert.ok(clips.length >= 5, 'expected at least five valid clips');
assert.ok(clips.every((clip) => clip.playerName && clip.pauseAt > 0), 'clip metadata should be parsed');

let changes = 0;
const engine = new GameEngine(clips, () => { changes += 1; }, true);
const first = engine.joinPlayer('persistent-controller-token-00001', 'Alex');
assert.equal(first.ok, true);
if (!first.ok) throw new Error('initial player should join');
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

  engine.devAdvance(); // VOTE_REVEAL → VIDEO_RESUMING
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
    assert.equal(engine.hostState('http://example.local/').phase, 'AWARD_RELEGATED', 'the final table stays hidden until after the awards');
  }
}

assert.equal(engine.hostState('http://example.local/').phase, 'AWARD_RELEGATED');
assert.equal(engine.canReact(first.player.id), false, 'reactions close for awards');
assert.equal(engine.hostState('http://example.local/').award?.kind, 'RELEGATED');
assert.equal(engine.togglePause().paused, true);
const pausedRemaining = engine.hostState('http://example.local/').awardRemainingMs;
assert.ok(pausedRemaining !== null && pausedRemaining > 0);
assert.equal(engine.skipLeaderboard().ok, false, 'paused awards cannot be advanced');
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
assert.equal(engine.playAgain().ok, true);
assert.equal(engine.hostState('http://example.local/').phase, 'COUNTDOWN');
assert.equal(engine.playerState(first.player.id).player?.score, 0, 'play again resets scores and preserves the player');
engine.returnToLobby();
assert.equal(engine.hostState('http://example.local/').phase, 'LOBBY');
assert.ok(changes > 20, 'state change notifications are produced across the match');
console.log('Server-authoritative game engine test passed.');

// Exercise the actual award timers rather than only manual advancement.
const timedEngine = new GameEngine([clips[0]], () => {}, true);
const timedPlayer = timedEngine.joinPlayer('timed-controller-token-00000001', 'Timer');
assert.ok(timedPlayer.ok);
assert.equal(timedEngine.setTiming({ voteSeconds: 10, leaderboardSeconds: 3 }).ok, true);
assert.equal(timedEngine.startGame().ok, true);
for (let step = 0; step < 6; step += 1) timedEngine.devAdvance();
assert.equal(timedEngine.getPhase(), 'AWARD_RELEGATED');
const deadline = timedEngine.hostState('http://example.local/').awardDeadlineAt;
assert.ok(deadline && deadline - Date.now() > 5800 && deadline - Date.now() <= 6000, 'award lasts twice the selected table duration');
await new Promise((resolve) => setTimeout(resolve, 6150));
assert.equal(timedEngine.getPhase(), 'AWARD_HOT_STREAK', 'award advances automatically');
assert.ok((timedEngine.hostState('http://example.local/').awardDeadlineAt ?? 0) - Date.now() > 5800, 'second award also gets twice the table duration');
assert.equal(timedEngine.skipLeaderboard().ok, true);
assert.equal(timedEngine.getPhase(), 'AWARD_CLAIRVOYENT');
assert.ok((timedEngine.hostState('http://example.local/').awardDeadlineAt ?? 0) - Date.now() > 5800, 'third award also gets twice the table duration');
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
for (let step = 0; step < 6; step += 1) revealEngine.devAdvance();
for (let step = 0; step < 3; step += 1) revealEngine.devAdvance();
const revealPlayer = revealPlayers[0];
if (!revealPlayer.ok) throw new Error('reveal player should join');
const multiFinal = revealEngine.playerState(revealPlayer.player.id);
assert.equal(multiFinal.phase, 'FINAL_RESULTS');
assert.equal(multiFinal.finalRevealCompleteAt! - multiFinal.finalRevealStartedAt!, 6000, 'three rows reveal over six seconds');
revealEngine.returnToLobby();
console.log('Award timing and final reveal tests passed.');
