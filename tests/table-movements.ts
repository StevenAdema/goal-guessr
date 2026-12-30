import assert from 'node:assert/strict';
import { describeTableMovements, movementPage } from '../src/lib/table-movements.js';

const player = (name: string, previousRank: number, rank: number) => ({ id: name, name, previousRank, rank });

assert.deepEqual(describeTableMovements([player('Leader', 1, 1), player('Alex', 3, 2), player('Blair', 2, 3)]), ['Alex overtakes Blair for second place.']);
assert.deepEqual(describeTableMovements([player('Leader', 1, 1), player('Second', 2, 2), player('Casey', 4, 3), player('Drew', 3, 3)]), ['Casey joins Drew in a tie for third place.']);
assert.deepEqual(describeTableMovements([player('Alex', 1, 1), player('Blair', 1, 2)]), ['Alex moves ahead of Blair for first place.']);
assert.deepEqual(describeTableMovements([player('Leader', 1, 1), player('Alex', 4, 2), player('Blair', 2, 4), player('Drew', 3, 2)]), ['Alex overtakes Blair and joins Drew in a tie for second place.', 'Drew overtakes Blair for a share of second place.']);
assert.deepEqual(describeTableMovements([player('Alex', 1, 1), player('Blair', 1, 1)]), [], 'unchanged ties do not create false moves');
assert.deepEqual(describeTableMovements([player('Alex', 1, 1), player('Blair', 1, 1), player('Casey', 1, 3)]), ['Alex moves ahead of Casey for a share of first place.', 'Blair moves ahead of Casey for a share of first place.']);
const crowded = Array.from({ length: 15 }, (_, i) => player(`Player ${i + 1}`, 1, i < 7 ? 1 : 8));
assert.equal(describeTableMovements(crowded).length, 7, 'large changes produce one concise note per player who moved ahead');
assert.match(describeTableMovements(crowded)[0], /Player 8 and 7 others/);
assert.deepEqual([0, 699, 700, 1399, 1400, 2100].map((elapsed) => movementPage(elapsed, 2100, 7)), [0, 0, 1, 1, 2, 2], 'seven single-column notes rotate through three pages within the table time');
assert.equal(movementPage(2100, 2100, 15), 4, 'the last page remains visible up to the deadline');
assert.equal(movementPage(1400, 2100, 5, 2), 2, 'wrapped notes can use smaller pages within the same time');
assert.equal(movementPage(-100, 2100, 0), 0);
console.log('Table movement descriptions passed.');
