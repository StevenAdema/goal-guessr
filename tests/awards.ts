import assert from 'node:assert/strict';
import { calculateAwards, type RoundHistory } from '../server/awards.js';
import { AVATARS } from '../shared/config.js';
import type { PublicPlayer } from '../shared/types.js';
import { finalTableDesignation } from '../src/lib/standings.js';

assert.deepEqual([1, 2, 3, 4, 5, 5, 5].map((_, index, table) => finalTableDesignation(index, table.length)), ['promoted', 'promoted', null, null, null, 'relegated', 'relegated'], 'exactly the top and bottom two rows receive labels');
assert.deepEqual([1, 1, 1, 1, 1].map((_, index, table) => finalTableDesignation(index, table.length)), ['promoted', 'promoted', null, 'relegated', 'relegated'], 'ties do not expand the promotion or relegation zones');
assert.deepEqual([1, 2, 3].map((_, index, table) => finalTableDesignation(index, table.length)), ['promoted', 'promoted', 'relegated'], 'promotion takes priority when zones overlap in small groups');
assert.deepEqual([1, 2].map((_, index, table) => finalTableDesignation(index, table.length)), ['promoted', 'promoted']);
assert.deepEqual([1].map((_, index, table) => finalTableDesignation(index, table.length)), ['promoted']);
assert.equal(finalTableDesignation(0, 0), null);

const players: PublicPlayer[] = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, name: `Player ${i}`, avatar: AVATARS[i], connected: true, score: i < 2 ? 0 : i, correct: i, incorrect: 0, missed: 0, rank: i + 1, previousRank: i + 1, simulated: false }));
const round = (correct: string[], incorrectCount: number, playerName = 'Bruno', outcome: RoundHistory['outcome'] = 'goal'): RoundHistory =>
  ({ playerName, outcome, correct, incorrectCount, minority: [], split: correct.length > 0 && correct.length === incorrectCount });

const rounds = [round(['p2'], 7), round(['p3'], 3, 'Rooney', 'no_goal'), round(['p4', 'p5'], 10), round(['p2', 'p4'], 0)];
let [relegated, streak, clairvoyent] = calculateAwards(players, rounds);
assert.deepEqual(relegated.recipients.map((p) => p.id), ['p0', 'p1'], 'lowest score ties share relegation');
assert.deepEqual(streak.recipients.map((p) => p.id), ['p4'], 'only consecutive correct guesses count');
assert.deepEqual(clairvoyent.recipients.map((p) => p.id), ['p2', 'p3'], 'all solo minority calls qualify even with different vote counts');
assert.ok('soloCalls' in clairvoyent);
assert.deepEqual(clairvoyent.soloCalls, [
  { roundNumber: 1, playerId: 'p2', shot: 'Bruno goal' },
  { roundNumber: 2, playerId: 'p3', shot: 'Rooney miss' },
]);

[, , clairvoyent] = calculateAwards(players, [round(['p1'], 7), round(['p1'], 1), round(['p1'], 7, 'Doku')]);
assert.deepEqual(clairvoyent.recipients.map((p) => p.id), ['p1'], 'the same player can make several solo calls');
assert.ok('soloCalls' in clairvoyent);
assert.deepEqual(clairvoyent.soloCalls.map((call) => call.roundNumber), [1, 3], 'each solo call keeps its original round number');

[, , clairvoyent] = calculateAwards(players, [round(['p2', 'p4'], 6), round(['p1'], 7)]);
assert.deepEqual(clairvoyent.recipients.map((p) => p.id), ['p1'], '1 against 7 beats 2 against 6');
assert.ok('metric' in clairvoyent && clairvoyent.metric === 'ROUND 2');
assert.equal(clairvoyent.detail, 'For the Bruno goal, Player 1 made the correct call when all other voters disagreed.');

[, , clairvoyent] = calculateAwards(players, [round(['p2', 'p4'], 6, 'Rooney', 'no_goal')]);
assert.deepEqual(clairvoyent.recipients.map((p) => p.id), ['p2', 'p4'], 'both correct voters on the winning shot share the award');
assert.ok('detail' in clairvoyent);
assert.equal(clairvoyent.detail, 'For the Rooney miss, Player 2 and Player 4 made the correct call when all other voters disagreed.');

[, , clairvoyent] = calculateAwards(players, [round(['p1', 'p2'], 6), round(['p3', 'p4'], 8), round(['p5', 'p6'], 8)]);
assert.deepEqual(clairvoyent.recipients.map((p) => p.id), ['p3', 'p4'], 'only the first round with the strongest ratio wins');
[, , clairvoyent] = calculateAwards(players, [round(['p1', 'p2'], 6), round(['p3', 'p4', 'p5'], 9)]);
assert.deepEqual(clairvoyent.recipients.map((p) => p.id), ['p1', 'p2'], 'equal ratios with different voter counts also select the first round');
[, , clairvoyent] = calculateAwards(players, [round(['p1', 'p2', 'p3'], 9), round(['p4', 'p5'], 7)]);
assert.deepEqual(clairvoyent.recipients.map((p) => p.id), ['p4', 'p5'], '2 against 7 beats 3 against 9 despite fewer incorrect votes');
[, streak, clairvoyent] = calculateAwards(players, [round([], 8), round(['p0'], 1)]);
assert.equal(clairvoyent.recipients.length, 0, 'a tie or zero correct votes is not a minority win');
assert.ok('metric' in clairvoyent && clairvoyent.metric === 'NO AWARD');
assert.deepEqual(streak.recipients.map((p) => p.id), ['p0']);
[relegated, streak, clairvoyent] = calculateAwards(players, []);
assert.equal(relegated.recipients.length, 0);
assert.equal(streak.recipients.length, 0);
assert.equal(clairvoyent.recipients.length, 0);
console.log('Award selection tests passed.');
