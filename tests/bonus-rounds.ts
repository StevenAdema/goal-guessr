import assert from 'node:assert/strict';
import { parseClipFilename, type Clip } from '../server/clips.js';
import { selectBalancedClips } from '../server/clip-selection.js';
import { GameEngine } from '../server/game.js';
import { GAME_CONFIG } from '../shared/config.js';

const regularName = parseClipFilename('g_van_persie_6.32.mp4', '/tmp');
const bonusGoal = parseClipFilename('b_g_van_persie_3.82.mp4', '/tmp');
const bonusMiss = parseClipFilename('b_m_ronaldo_5.21.mp4', '/tmp');
assert.ok(regularName && bonusGoal && bonusMiss);
assert.equal(regularName.isBonus, false);
assert.deepEqual([bonusGoal.isBonus, bonusGoal.outcome, bonusGoal.playerName, bonusGoal.pauseAt], [true, 'goal', 'Van Persie', 3.82]);
assert.deepEqual([bonusMiss.isBonus, bonusMiss.outcome], [true, 'no_goal']);
assert.equal(parseClipFilename('b_salah_3.82.mp4', '/tmp'), null);
assert.equal(parseClipFilename('b_g_salah_0.mp4', '/tmp'), null);

function clip(id: string, outcome: Clip['outcome'], isBonus: boolean): Clip {
  return { id, filename: `${id}.mp4`, filePath: `/tmp/${id}.mp4`, playerName: id, pauseAt: 1, outcome, isBonus };
}

// Check every small availability/selection combination against the best feasible outcome split.
for (let rg = 0; rg <= 3; rg += 1) for (let rm = 0; rm <= 3; rm += 1) for (let bg = 0; bg <= 2; bg += 1) for (let bm = 0; bm <= 2; bm += 1) {
  const library = [
    ...Array.from({ length: rg }, (_, i) => clip(`rg${i}`, 'goal', false)),
    ...Array.from({ length: rm }, (_, i) => clip(`rm${i}`, 'no_goal', false)),
    ...Array.from({ length: bg }, (_, i) => clip(`bg${i}`, 'goal', true)),
    ...Array.from({ length: bm }, (_, i) => clip(`bm${i}`, 'no_goal', true)),
  ];
  for (let n = 0; n <= rg + rm; n += 1) for (let b = 0; b <= bg + bm; b += 1) {
    const chosen = selectBalancedClips(library, n, b, () => .37);
    assert.equal(chosen.length, n + b);
    assert.equal(new Set(chosen.map((item) => item.id)).size, chosen.length, 'never repeat a clip');
    assert.ok(chosen.slice(0, n).every((item) => !item.isBonus));
    assert.ok(chosen.slice(n).every((item) => item.isBonus));
    const difference = Math.abs(2 * chosen.filter((item) => item.outcome === 'goal').length - chosen.length);
    let best = Infinity;
    for (let x = 0; x <= rg; x += 1) for (let y = 0; y <= bg; y += 1) {
      if (x <= n && n - x <= rm && y <= b && b - y <= bm) best = Math.min(best, Math.abs(2 * (x + y) - n - b));
    }
    assert.equal(difference, best, 'combined goal/miss balance is optimal');
  }
}

const normalClips = Array.from({ length: 9 }, (_, i) => clip(`normal${i}`, 'goal', false));
const specialClip = clip('bonus', 'goal', true);
const engine = new GameEngine([...normalClips, specialClip], () => {}, true);
const joined = engine.joinPlayer('bonus-test-session-token-0000001', 'Tester');
assert.ok(joined.ok);
assert.equal(engine.setBonusCount(2).ok, false, 'cannot select more bonus clips than available');
assert.equal(engine.setBonusCount(6).ok, false, 'cannot select more than five bonus clips');
assert.equal(engine.setBonusCount(1).ok, true);
assert.equal(engine.setTiming({ voteSeconds: 5, leaderboardSeconds: 3 }).ok, true);
assert.equal(engine.startGame().ok, true);
assert.equal(engine.setBonusCount(0).ok, false, 'bonus selection is locked during the game');
assert.equal(engine.hostState('test').totalRounds, 10);
assert.equal(engine.hostState('test').maxPossiblePoints, 11);

for (let i = 0; i < 9; i += 1) {
  assert.equal(engine.hostState('test').currentClip?.isBonus, false);
  engine.devAdvance(); engine.devAdvance();
  assert.equal(engine.castVote(joined.player.id, 'no_goal').ok, true);
  engine.devAdvance(); engine.devAdvance(); engine.devAdvance();
  assert.equal(engine.playerState(joined.player.id).personalResult?.points, 0);
  engine.devAdvance();
  assert.equal(engine.getPhase(), 'LEADERBOARD');
  engine.skipLeaderboard();
}

assert.equal(engine.getPhase(), 'BONUS_INTRO', 'intro occurs once before the bonus section');
const intro = engine.hostState('test');
assert.equal(intro.bonusRoundCount, 1);
assert.equal(intro.currentClip, null);
assert.equal(intro.nextClip?.isBonus, true, 'the first bonus clip can be preloaded');
assert.ok(intro.bonusIntroDeadlineAt && intro.bonusIntroDeadlineAt - Date.now() > 4800 && intro.bonusIntroDeadlineAt - Date.now() <= 5000, 'intro uses the voting duration');
assert.equal(engine.castVote(joined.player.id, 'goal').ok, false, 'voting is closed during the intro');
assert.equal(engine.togglePause().paused, true);
const paused = engine.hostState('test').bonusIntroRemainingMs;
await new Promise((resolve) => setTimeout(resolve, 120));
assert.equal(engine.hostState('test').bonusIntroRemainingMs, paused, 'intro timer freezes during pause');
assert.equal(engine.togglePause().paused, false);
await new Promise((resolve) => setTimeout(resolve, (paused ?? 0) + 150));
assert.equal(engine.getPhase(), 'COUNTDOWN', 'intro advances automatically');
assert.equal(engine.hostState('test').currentClip?.isBonus, true);
assert.equal(engine.playerState(joined.player.id).isBonusRound, true);
engine.devAdvance(); engine.devAdvance();
assert.equal(engine.castVote(joined.player.id, 'goal').ok, true);
engine.devAdvance(); engine.devAdvance(); engine.devAdvance();
const result = engine.playerState(joined.player.id);
assert.equal(result.personalResult?.points, 2, 'one correct bonus prediction earns two points');
assert.equal(result.player?.score, 2);
assert.equal(result.player?.correct, 1, 'bonus points do not double the correct prediction count');
assert.equal(result.player?.incorrect, 9);
assert.equal(result.player!.correct / (result.player!.correct + result.player!.incorrect + result.player!.missed), .1, 'one correct prediction out of ten is 10% accuracy');
assert.equal(engine.hostVideoEnded('bonus').ok, false, 'a completed bonus round cannot score twice');
assert.equal(engine.playerState(joined.player.id).player?.score, 2);
engine.devAdvance();
assert.equal(engine.getPhase(), 'GAME_OVER');
engine.devAdvance();
engine.devAdvance(); engine.devAdvance(); engine.devAdvance();
await new Promise((resolve) => setTimeout(resolve, GAME_CONFIG.finalRevealLeadMs + 150));
assert.equal(engine.playAgain().ok, true);
assert.equal(engine.playerState(joined.player.id).player?.score, 0);
assert.equal(engine.hostState('test').selectedBonusCount, 1, 'play again retains the selected bonus count');
for (let i = 0; i < 9; i += 1) assert.equal(engine.skipCurrentClip().ok, true);
assert.equal(engine.getPhase(), 'BONUS_INTRO', 'skipping the last normal clip still introduces the bonus section');
engine.devAdvance();
assert.equal(engine.hostState('test').maxPossiblePoints, 2, 'skipped clips reduce the maximum available points');
assert.equal(engine.skipCurrentClip().ok, true);
assert.equal(engine.getPhase(), 'GAME_OVER');
engine.returnToLobby();

const bonusOnly = new GameEngine([specialClip], () => {}, true);
assert.ok(bonusOnly.joinPlayer('bonus-only-session-token-000001', 'Solo').ok);
assert.equal(bonusOnly.startGame().ok, false);
assert.equal(bonusOnly.setBonusCount(1).ok, true);
assert.equal(bonusOnly.startGame().ok, true);
assert.equal(bonusOnly.getPhase(), 'BONUS_INTRO', 'a bonus-only library starts with the intro');
bonusOnly.returnToLobby();
console.log('Bonus rounds, accuracy, clip parsing, and balancing tests passed.');
