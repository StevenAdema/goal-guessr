import assert from 'node:assert/strict';
import { io, type Socket } from 'socket.io-client';
import type { HostGameState, PlayerGameState } from '../shared/types.js';

process.env.PORT = process.env.PORT ?? '3199';
process.env.GOAL_GUESSR_DEV = '1';

await import('../server/index.js');

const baseUrl = `http://${process.env.TEST_HOST ?? '127.0.0.1'}:${process.env.PORT}`;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean, label: string, timeout = 4000): Promise<void> {
  const untilAt = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() > untilAt) throw new Error(`Timed out waiting for ${label}`);
    await delay(25);
  }
}

function connect(): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(baseUrl, { transports: ['websocket'], timeout: 3500, reconnection: false });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

function ack<T>(socket: Socket, event: string, ...args: unknown[]): Promise<T> {
  return new Promise((resolve) => socket.emit(event, ...args, (result: T) => resolve(result)));
}

let healthy = false;
for (let index = 0; index < 30; index += 1) {
  try { healthy = (await fetch(`${baseUrl}/api/health`)).ok; } catch { healthy = false; }
  if (healthy) break;
  await delay(50);
}
assert.equal(healthy, true, 'server health endpoint should start');

const health = await fetch(`${baseUrl}/api/health`).then((response) => response.json()) as { clips: number };
assert.ok(health.clips >= 5, 'expected supplied clips to be discovered');
const hostToken = await fetch(`${baseUrl}/api/host-token`).then((response) => response.json()) as { token: string };

const host = await connect();
const player = await connect();
let hostState: HostGameState | null = null;
let playerState: PlayerGameState | null = null;
const hostReactions: string[] = [];
const playerReactions: string[] = [];
let hostOwnsAudio = false;
const currentHostState = (): HostGameState | null => hostState;
const currentPlayerState = (): PlayerGameState | null => playerState;
host.on('game:state', (state: HostGameState) => { hostState = state; });
player.on('game:state', (state: PlayerGameState) => { playerState = state; });
host.on('game:reaction', (reaction: string) => { hostReactions.push(reaction); });
host.on('host:audio-owner', (owner: boolean) => { hostOwnsAudio = owner; });
player.on('game:reaction', (reaction: string) => { playerReactions.push(reaction); });

assert.equal((await ack<{ ok: boolean }>(host, 'host:register', { token: hostToken.token })).ok, true, 'local host registration');
await until(() => hostOwnsAudio, 'first host owns audio');
const secondHost = await connect();
let secondOwnsAudio = false;
secondHost.on('host:audio-owner', (owner: boolean) => { secondOwnsAudio = owner; });
assert.equal((await ack<{ ok: boolean }>(secondHost, 'host:register', { token: hostToken.token })).ok, true, 'second local host registration');
await until(() => !hostOwnsAudio && secondOwnsAudio, 'only the latest host owns audio');
secondHost.disconnect();
await until(() => hostOwnsAudio, 'audio returns when the second host disconnects');
const join = await ack<{ ok: boolean; error?: string }>(player, 'player:join', { token: 'a-persistent-test-token-000000000001', username: 'Smoke Tester' });
assert.equal(join.ok, true, join.error);
await until(() => hostState?.players.length === 1 && playerState?.player?.name === 'Smoke Tester', 'joined player state');
let leftReason: string | null = null;
player.on('player:left', (reason: string) => { leftReason = reason; });
assert.equal((await ack<{ ok: boolean }>(player, 'player:leave')).ok, true, 'player can leave the lobby');
await until(() => currentHostState()?.players.length === 0 && leftReason === 'left', 'player removed from lobby');
assert.equal((await ack<{ ok: boolean }>(player, 'player:join', { token: 'a-persistent-test-token-000000000001', username: 'New Name' })).ok, true, 'player can rejoin with a new name');
await until(() => currentHostState()?.players[0]?.name === 'New Name', 'new name in lobby');
assert.equal((await ack<{ ok: boolean }>(player, 'player:join', { token: 'a-persistent-test-token-000000000001', username: 'New Name' })).ok, true, 'same socket can rejoin safely');
assert.equal(currentHostState()?.players[0]?.connected, true, 'repeat join stays connected');
assert.equal((await ack<{ ok: boolean; error?: string }>(player, 'player:vote', 'goal')).ok, false, 'cannot vote from lobby');
assert.equal((await ack<{ ok: boolean }>(player, 'player:reaction', 'cheer')).ok, false, 'cannot react from lobby');
assert.equal((await ack<{ ok: boolean }>(host, 'player:reaction', 'boo')).ok, false, 'only players may send reactions');
assert.equal((await ack<{ ok: boolean }>(host, 'host:set-round-count', 5)).ok, true, 'set five rounds');
assert.equal((await ack<{ ok: boolean; error?: string }>(host, 'host:start-game')).ok, true, 'start game');
await until(() => hostState?.phase === 'COUNTDOWN' && !!hostState.currentClip, 'first countdown');

const clipUrl = hostState!.currentClip!.videoUrl;
assert.match(clipUrl, /^\/api\/video\/[a-f0-9]+$/, 'clip URL is opaque');
const range = await fetch(`${baseUrl}${clipUrl}`, { headers: { Range: 'bytes=0-127' } });
assert.equal(range.status, 206, 'video endpoint honors range requests');
assert.equal(range.headers.get('accept-ranges'), 'bytes');
assert.equal((await range.arrayBuffer()).byteLength, 128);

for (let round = 0; round < 5; round += 1) {
  host.emit('host:dev-advance'); // COUNTDOWN → VIDEO_PLAYING
  await until(() => hostState?.phase === 'VIDEO_PLAYING', `round ${round + 1} video`);
  host.emit('host:dev-advance'); // VIDEO_PLAYING → VOTING
  await until(() => hostState?.phase === 'VOTING', `round ${round + 1} voting`);
  assert.equal((await ack<{ ok: boolean }>(player, 'player:vote', round % 2 === 0 ? 'goal' : 'no_goal')).ok, true, 'first vote is accepted');
  assert.equal((await ack<{ ok: boolean }>(player, 'player:vote', 'goal')).ok, false, 'duplicate vote is rejected');
  await until(() => hostState?.phase === 'VOTE_REVEAL', `round ${round + 1} secret vote reveal`);
  assert.equal(currentHostState()?.result, null, 'outcome remains secret through vote reveal');
  host.emit('host:dev-advance'); // VOTE_REVEAL → VIDEO_FADE_IN
  await until(() => hostState?.phase === 'VIDEO_FADE_IN', `round ${round + 1} replay fade`);
  assert.equal(currentHostState()?.result, null, 'outcome stays secret during the fade');
  host.emit('host:dev-advance'); // VIDEO_FADE_IN → VIDEO_RESUMING
  await until(() => hostState?.phase === 'VIDEO_RESUMING', `round ${round + 1} replay resume`);
  if (round === 0) {
    assert.equal((await ack<{ ok: boolean }>(player, 'player:reaction', 'invalid')).ok, false, 'unknown reactions are rejected');
    const burst = await Promise.all(['cheer', 'cheer', 'cheer', 'boo'].map((reaction) => ack<{ ok: boolean }>(player, 'player:reaction', reaction)));
    assert.ok(burst.every((response) => response.ok), 'rapid reactions are accepted individually');
    await until(() => hostReactions.length === 4, 'reaction burst on host');
    assert.deepEqual(hostReactions, ['cheer', 'cheer', 'cheer', 'boo']);
    assert.deepEqual(playerReactions, [], 'reactions are sent only to host displays');
  }
  host.emit('host:dev-advance'); // VIDEO_RESUMING → ROUND_RESULT
  await until(() => hostState?.phase === 'ROUND_RESULT', `round ${round + 1} scored result`);
  if (round === 0) assert.equal((await ack<{ ok: boolean }>(player, 'player:reaction', 'cheer')).ok, true, 'reactions work on round results');
  assert.ok((currentPlayerState()?.player?.score ?? 0) >= 0 && (currentPlayerState()?.player?.score ?? 0) <= round + 1, 'score stays within played rounds');
  host.emit('host:dev-advance'); // ROUND_RESULT → leaderboard or awards
  if (round < 4) {
    await until(() => hostState?.phase === 'LEADERBOARD', `round ${round + 1} table`);
    if (round === 0) assert.equal((await ack<{ ok: boolean }>(player, 'player:reaction', 'boo')).ok, true, 'reactions work on the leaderboard');
    host.emit('host:dev-advance');
    await until(() => hostState?.phase === 'COUNTDOWN', `round ${round + 1} advance`);
  } else {
    await until(() => hostState?.phase === 'GAME_OVER', 'game over starts before the awards');
    host.emit('host:dev-advance');
    await until(() => currentHostState()?.phase === 'AWARD_RELEGATED', 'awards start before the final table');
    assert.equal((await ack<{ ok: boolean }>(player, 'player:reaction', 'boo')).ok, false, 'reactions close for awards');
  }
}

for (const next of ['AWARD_HOT_STREAK', 'AWARD_CLAIRVOYENT', 'FINAL_RESULTS'] as const) {
  host.emit('host:dev-advance');
  await until(() => currentHostState()?.phase === next, `award sequence ${next}`);
}
assert.equal((await ack<{ ok: boolean }>(player, 'host:previous-award')).ok, false, 'players cannot rewind awards');
assert.equal((await ack<{ ok: boolean }>(host, 'host:previous-award')).ok, true);
await until(() => currentHostState()?.phase === 'AWARD_CLAIRVOYENT' && currentPlayerState()?.phase === 'AWARD_CLAIRVOYENT', 'previous award on host and controller');
host.emit('host:skip-leaderboard');
await until(() => currentHostState()?.phase === 'FINAL_RESULTS', 'return to final reveal');
await until(() => currentHostState()?.finalRevealComplete === true, 'champion reveal');
assert.equal(currentHostState()?.totalRounds, 5, 'five rounds completed');
assert.equal(currentPlayerState()?.player?.correct, currentPlayerState()?.player?.score, 'one point exactly per correct prediction');
assert.equal((await ack<{ ok: boolean }>(host, 'host:play-again')).ok, true, 'play again works');
await until(() => hostState?.phase === 'COUNTDOWN' && playerState?.player?.score === 0, 'play again score reset');
host.emit('host:return-lobby');
await until(() => hostState?.phase === 'LOBBY' && playerState?.phase === 'LOBBY', 'return to lobby');

if ((currentHostState()?.availableBonusClips ?? 0) > 0) {
  assert.equal((await ack<{ ok: boolean }>(player, 'host:set-bonus-count', 1)).ok, false, 'only the host can change bonus settings');
  assert.equal((await ack<{ ok: boolean }>(host, 'host:set-bonus-count', 1)).ok, true, 'select one bonus round');
  assert.equal((await ack<{ ok: boolean }>(host, 'host:set-bonus-count', 6)).ok, false, 'no more than five bonus rounds');
  assert.equal((await ack<{ ok: boolean }>(host, 'host:start-game')).ok, true, 'start with a bonus round');
  await until(() => currentHostState()?.phase === 'COUNTDOWN', 'regular rounds before bonus');
  assert.equal((await ack<{ ok: boolean }>(host, 'host:set-bonus-count', 0)).ok, false, 'bonus settings lock during play');
  for (let round = 0; round < 5; round += 1) {
    const clipId = currentHostState()!.currentClip!.id;
    assert.equal((await ack<{ ok: boolean }>(host, 'host:skip-clip')).ok, true, 'skip regular clip');
    await until(() => currentHostState()?.phase === 'BONUS_INTRO' || currentHostState()?.currentClip?.id !== clipId, 'advance to next clip');
  }
  await until(() => currentHostState()?.phase === 'BONUS_INTRO' && currentPlayerState()?.phase === 'BONUS_INTRO', 'bonus introduction on both screens');
  assert.equal(currentHostState()?.bonusRoundCount, 1);
  assert.equal(currentHostState()?.maxPossiblePoints, 2, 'skipped clips do not count toward maximum score');
  assert.ok((currentHostState()?.bonusIntroDeadlineAt ?? 0) > Date.now(), 'bonus introduction has a server deadline');
  assert.equal((await ack<{ ok: boolean }>(player, 'player:vote', 'goal')).ok, false, 'cannot vote during bonus introduction');
  assert.equal((await ack<{ ok: boolean }>(host, 'host:toggle-pause')).ok, true);
  await until(() => currentHostState()?.paused === true, 'pause bonus introduction');
  assert.ok((currentHostState()?.bonusIntroRemainingMs ?? 0) > 0);
  assert.equal((await ack<{ ok: boolean }>(host, 'host:toggle-pause')).ok, true);
  host.emit('host:dev-advance');
  await until(() => currentHostState()?.phase === 'COUNTDOWN' && currentHostState()?.currentClip?.isBonus === true, 'bonus clip countdown');
  host.emit('host:dev-advance');
  await until(() => currentHostState()?.phase === 'VIDEO_PLAYING', 'bonus clip playback');
  host.emit('host:dev-advance');
  await until(() => currentHostState()?.phase === 'VOTING', 'bonus vote');
  assert.equal((await ack<{ ok: boolean }>(player, 'player:vote', 'goal')).ok, true);
  await until(() => currentHostState()?.phase === 'VOTE_REVEAL', 'bonus vote reveal');
  host.emit('host:dev-advance');
  await until(() => currentHostState()?.phase === 'VIDEO_FADE_IN', 'bonus replay fade');
  host.emit('host:dev-advance');
  await until(() => currentHostState()?.phase === 'VIDEO_RESUMING', 'bonus replay');
  host.emit('host:dev-advance');
  await until(() => currentHostState()?.phase === 'ROUND_RESULT' && currentPlayerState()?.phase === 'ROUND_RESULT', 'bonus scoring');
  const bonusCorrect = currentPlayerState()?.personalResult?.outcome === 'goal';
  assert.equal(currentPlayerState()?.player?.score, bonusCorrect ? 2 : 0, 'correct bonus vote earns exactly two points');
  assert.equal(currentPlayerState()?.player?.correct, bonusCorrect ? 1 : 0, 'bonus vote counts only once toward accuracy');
  assert.equal(currentPlayerState()?.personalResult?.points, bonusCorrect ? 2 : 0);
  console.log('Bonus-round socket integration passed.');
}

host.disconnect();
player.disconnect();
console.log('Server multiplayer smoke test passed.');
process.exit(0);
