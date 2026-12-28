import assert from 'node:assert/strict';
import { io, type Socket } from 'socket.io-client';
import type { HostGameState, PlayerGameState } from '../shared/types.js';

process.env.PORT = process.env.PORT ?? '3199';
process.env.GOAL_PANIC_DEV = '1';

await import('../server/index.js');

const baseUrl = `http://127.0.0.1:${process.env.PORT}`;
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
const currentHostState = (): HostGameState | null => hostState;
const currentPlayerState = (): PlayerGameState | null => playerState;
host.on('game:state', (state: HostGameState) => { hostState = state; });
player.on('game:state', (state: PlayerGameState) => { playerState = state; });

assert.equal((await ack<{ ok: boolean }>(host, 'host:register', { token: hostToken.token })).ok, true, 'local host registration');
const join = await ack<{ ok: boolean; error?: string }>(player, 'player:join', { token: 'a-persistent-test-token-000000000001', username: 'Smoke Tester' });
assert.equal(join.ok, true, join.error);
await until(() => hostState?.players.length === 1 && playerState?.player?.name === 'Smoke Tester', 'joined player state');
assert.equal((await ack<{ ok: boolean; error?: string }>(player, 'player:vote', 'goal')).ok, false, 'cannot vote from lobby');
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
  host.emit('host:dev-advance'); // VOTE_REVEAL → VIDEO_RESUMING
  await until(() => hostState?.phase === 'VIDEO_RESUMING', `round ${round + 1} replay resume`);
  host.emit('host:dev-advance'); // VIDEO_RESUMING → ROUND_RESULT
  await until(() => hostState?.phase === 'ROUND_RESULT', `round ${round + 1} scored result`);
  assert.ok((currentPlayerState()?.player?.score ?? 0) >= 0 && (currentPlayerState()?.player?.score ?? 0) <= round + 1, 'score stays within played rounds');
  host.emit('host:dev-advance'); // ROUND_RESULT → LEADERBOARD
  await until(() => hostState?.phase === 'LEADERBOARD', `round ${round + 1} table`);
  host.emit('host:dev-advance'); // leaderboard → next round / final
  await until(() => hostState?.phase === (round === 4 ? 'FINAL_RESULTS' : 'COUNTDOWN'), `round ${round + 1} advance`);
}

assert.equal(currentHostState()?.totalRounds, 5, 'five rounds completed');
assert.equal(currentPlayerState()?.player?.correct, currentPlayerState()?.player?.score, 'one point exactly per correct prediction');
assert.equal((await ack<{ ok: boolean }>(host, 'host:play-again')).ok, true, 'play again works');
await until(() => hostState?.phase === 'COUNTDOWN' && playerState?.player?.score === 0, 'play again score reset');
host.emit('host:return-lobby');
await until(() => hostState?.phase === 'LOBBY' && playerState?.phase === 'LOBBY', 'return to lobby');

host.disconnect();
player.disconnect();
console.log('Server multiplayer smoke test passed.');
process.exit(0);
