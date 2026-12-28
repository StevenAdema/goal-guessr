import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { scanClips } from '../server/clips.js';
import { GameEngine } from '../server/game.js';
import type { HostGameState, PublicPlayer } from '../shared/types.js';

const clips = scanClips(resolve(process.cwd(), 'data/videos'));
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
  assert.deepEqual(Object.keys(state.currentClip!), ['id', 'playerName', 'pauseAt', 'videoUrl'], 'client clip shape contains no outcome or filename');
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
  engine.devAdvance(); // VIDEO_RESUMING → ROUND_RESULT / scores
  state = engine.hostState('http://example.local/');
  assert.equal(state.phase, 'ROUND_RESULT');
  assert.ok(state.result, 'outcome is visible only after replay ends');
  const playerAfterRound: PublicPlayer | null = engine.playerState(first.player.id).player;
  assert.ok(playerAfterRound);
  assert.equal(playerAfterRound.score, playerAfterRound.correct, 'a correct answer is worth exactly one point');
  assert.ok(playerAfterRound.score <= index + 1);
  engine.devAdvance(); // ROUND_RESULT → LEADERBOARD
  assert.equal(engine.hostState('http://example.local/').phase, 'LEADERBOARD');
  engine.devAdvance(); // next round or final
}

assert.equal(engine.hostState('http://example.local/').phase, 'FINAL_RESULTS');
assert.equal(engine.playAgain().ok, true);
assert.equal(engine.hostState('http://example.local/').phase, 'COUNTDOWN');
assert.equal(engine.playerState(first.player.id).player?.score, 0, 'play again resets scores and preserves the player');
engine.returnToLobby();
assert.equal(engine.hostState('http://example.local/').phase, 'LOBBY');
assert.ok(changes > 20, 'state change notifications are produced across the match');
console.log('Server-authoritative game engine test passed.');
