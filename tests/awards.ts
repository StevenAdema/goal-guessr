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
const round = (correct: string[], incorrectCount: number): RoundHistory => ({ correct, incorrectCount, minority: [], split: correct.length > 0 && correct.length === incorrectCount });

const rounds = [round(['p2'], 7), round(['p3'], 7), round(['p4', 'p5'], 10), round(['p2', 'p4'], 0)];
let [relegated, streak, clairvoyent] = calculateAwards(players, rounds);
assert.deepEqual(relegated.recipients.map((p) => p.id), ['p0', 'p1'], 'lowest score ties share relegation');
assert.deepEqual(streak.recipients.map((p) => p.id), ['p4'], 'only consecutive correct guesses count');
assert.deepEqual(clairvoyent.recipients.map((p) => p.id), ['p2', 'p3'], 'equally strong solo minority rounds share the award');
assert.equal(clairvoyent.metric, '13% CORRECT', 'solo picks take priority even when a group has a smaller ratio');

[, , clairvoyent] = calculateAwards(players, [round(['p1', 'p2'], 6), round(['p3', 'p4'], 8), round(['p5', 'p6'], 8)]);
assert.deepEqual(clairvoyent.recipients.map((p) => p.id), ['p3', 'p4', 'p5', 'p6'], 'when no solo pick exists, the smallest correct-voter ratio wins, including ties');
[, , clairvoyent] = calculateAwards(players, [round(['p1', 'p2'], 6), round(['p3', 'p4', 'p5'], 9)]);
assert.deepEqual(clairvoyent.recipients.map((p) => p.id), ['p1', 'p2', 'p3', 'p4', 'p5'], 'equivalent minority ratios tie even with different voter counts');
[, streak, clairvoyent] = calculateAwards(players, [round([], 8), round(['p0'], 1)]);
assert.equal(clairvoyent.recipients.length, 0, 'a tie or zero correct votes is not a minority win');
assert.deepEqual(streak.recipients.map((p) => p.id), ['p0']);
[relegated, streak, clairvoyent] = calculateAwards(players, []);
assert.equal(relegated.recipients.length, 0);
assert.equal(streak.recipients.length, 0);
assert.equal(clairvoyent.recipients.length, 0);
console.log('Award selection tests passed.');
