import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request } from 'express';
import { Server, type Socket } from 'socket.io';
import { GAME_CONFIG } from '../shared/config.js';
import { scanClips } from './clips.js';
import { GameEngine } from './game.js';

const rootDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDirectory = resolve(rootDirectory, 'dist');
const clips = scanClips(resolve(rootDirectory, GAME_CONFIG.videoDirectory));
const clipsById = new Map(clips.map((clip) => [clip.id, clip]));
const hostSecret = randomBytes(32).toString('hex');
const devMode = process.env.GOAL_GUESSR_DEV === '1' || process.env.GOAL_PANIC_DEV === '1';

const interfaces = networkInterfaces();
const localNetworkAddresses = new Set<string>(['127.0.0.1', '::1', 'localhost']);
for (const values of Object.values(interfaces)) {
  for (const value of values ?? []) {
    if (value.internal || value.family !== 'IPv4') continue;
    localNetworkAddresses.add(value.address);
  }
}

const isServerComputer = (address: string | undefined): boolean => {
  if (!address) return false;
  return localNetworkAddresses.has(address.replace(/^::ffff:/, '').toLowerCase());
};

const localIp = (): string | null => {
  for (const values of Object.values(interfaces)) {
    for (const value of values ?? []) {
      if (value.family === 'IPv4' && !value.internal) return value.address;
    }
  }
  return null;
};

const port = GAME_CONFIG.port;
const lanIp = localIp();
const joinUrl = `http://${lanIp ?? 'localhost'}:${port}/`;

const app = express();
app.disable('x-powered-by');
app.get('/api/health', (_request, response) => response.json({ ok: true, clips: clips.length }));
app.get('/api/host-token', (request, response) => {
  if (!isServerComputer(request.socket.remoteAddress)) {
    response.status(403).json({ error: 'Host controls must be opened from this computer using http://localhost.' });
    return;
  }
  response.setHeader('Cache-Control', 'no-store');
  response.json({ token: hostSecret });
});

app.get('/api/video/:id', (request: Request<{ id: string }>, response) => {
  const clip = clipsById.get(request.params.id);
  if (!clip || !existsSync(clip.filePath)) {
    response.sendStatus(404);
    return;
  }

  const size = statSync(clip.filePath).size;
  const range = request.headers.range;
  response.setHeader('Accept-Ranges', 'bytes');
  response.setHeader('Content-Type', 'video/mp4');
  response.setHeader('Cache-Control', 'private, max-age=3600');

  if (!range) {
    response.status(200).setHeader('Content-Length', size);
    createReadStream(clip.filePath).pipe(response);
    return;
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match) {
    response.status(416).setHeader('Content-Range', `bytes */${size}`).end();
    return;
  }
  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= size) {
    response.status(416).setHeader('Content-Range', `bytes */${size}`).end();
    return;
  }
  const safeEnd = Math.min(end, size - 1);
  response.status(206);
  response.setHeader('Content-Range', `bytes ${start}-${safeEnd}/${size}`);
  response.setHeader('Content-Length', safeEnd - start + 1);
  createReadStream(clip.filePath, { start, end: safeEnd }).pipe(response);
});

if (existsSync(distDirectory)) app.use(express.static(distDirectory, { index: false }));

const httpServer = createServer(app);
const io = new Server(httpServer, {
  transports: ['websocket', 'polling'],
  serveClient: false,
  pingTimeout: 20_000,
});

type SocketRole = { kind: 'host' } | { kind: 'player'; playerId: string };
const roles = new Map<string, SocketRole>();
const hostSockets = new Set<string>();
const playerSockets = new Map<string, Set<string>>();

let emitAllStates: () => void = () => {};
const game = new GameEngine(clips, () => emitAllStates(), devMode);

const emitState = (socket: Socket): void => {
  const role = roles.get(socket.id);
  if (!role) return;
  if (role.kind === 'host') socket.emit('game:state', game.hostState(joinUrl));
  else socket.emit('game:state', game.playerState(role.playerId));
};

emitAllStates = (): void => {
  for (const socketId of hostSockets) {
    const socket = io.sockets.sockets.get(socketId);
    if (socket) emitState(socket);
  }
  for (const socketIds of playerSockets.values()) {
    for (const socketId of socketIds) {
      const socket = io.sockets.sockets.get(socketId);
      if (socket) emitState(socket);
    }
  }
};

const updateHostAudioOwner = (): void => {
  const ownerId = [...hostSockets].at(-1);
  for (const socketId of hostSockets) io.sockets.sockets.get(socketId)?.emit('host:audio-owner', socketId === ownerId);
};

const detachRole = (socketId: string): void => {
  const role = roles.get(socketId);
  if (!role) return;
  roles.delete(socketId);
  if (role.kind === 'host') {
    hostSockets.delete(socketId);
    updateHostAudioOwner();
    return;
  }
  const socketIds = playerSockets.get(role.playerId);
  socketIds?.delete(socketId);
  if (!socketIds || socketIds.size === 0) {
    playerSockets.delete(role.playerId);
    game.disconnectPlayer(role.playerId);
  }
};

const detachPlayerSessions = (playerId: string, reason: 'left' | 'removed'): void => {
  const socketIds = playerSockets.get(playerId);
  if (!socketIds) return;
  playerSockets.delete(playerId);
  for (const socketId of socketIds) {
    roles.delete(socketId);
    io.sockets.sockets.get(socketId)?.emit('player:left', reason);
  }
};

const requireHost = (socket: Socket): boolean => roles.get(socket.id)?.kind === 'host';

io.on('connection', (socket) => {
  socket.on('host:register', (payload: { token?: string } | undefined, callback?: (result: { ok: boolean; error?: string }) => void) => {
    if (!isServerComputer(socket.handshake.address) || payload?.token !== hostSecret) {
      callback?.({ ok: false, error: 'Host controls are only available on the server computer.' });
      return;
    }
    detachRole(socket.id);
    roles.set(socket.id, { kind: 'host' });
    hostSockets.add(socket.id);
    updateHostAudioOwner();
    callback?.({ ok: true });
    emitState(socket);
  });

  socket.on('player:join', (payload: { token?: unknown; username?: unknown } | undefined, callback?: (result: unknown) => void) => {
    const result = game.joinPlayer(payload?.token, payload?.username);
    callback?.(result);
    if (!result.ok) return;
    const playerId = result.player.id;
    const previousRole = roles.get(socket.id);
    if (previousRole?.kind !== 'player' || previousRole.playerId !== playerId) detachRole(socket.id);
    roles.set(socket.id, { kind: 'player', playerId });
    const socketIds = playerSockets.get(playerId) ?? new Set<string>();
    socketIds.add(socket.id);
    playerSockets.set(playerId, socketIds);
    emitAllStates();
  });

  socket.on('player:jersey', (jersey: unknown, callback?: (result: { ok: boolean; error?: string }) => void) => {
    const role = roles.get(socket.id);
    if (!role || role.kind !== 'player') return callback?.({ ok: false, error: 'Join the game first.' });
    callback?.(game.setJersey(role.playerId, jersey));
  });

  socket.on('player:leave', (callback?: (result: { ok: boolean; error?: string }) => void) => {
    const role = roles.get(socket.id);
    if (!role || role.kind !== 'player') return callback?.({ ok: false, error: 'Join the game first.' });
    const result = game.removePlayer(role.playerId);
    if (result.ok) detachPlayerSessions(role.playerId, 'left');
    callback?.(result);
  });

  socket.on('player:vote', (choice: unknown, callback?: (result: { ok: boolean; error?: string }) => void) => {
    const role = roles.get(socket.id);
    if (!role || role.kind !== 'player') {
      callback?.({ ok: false, error: 'Join the game first.' });
      return;
    }
    callback?.(game.castVote(role.playerId, choice));
  });

  socket.on('player:reaction', (reaction: unknown, callback?: (result: { ok: boolean }) => void) => {
    const role = roles.get(socket.id);
    if (!role || role.kind !== 'player' || !game.canReact(role.playerId) || (reaction !== 'cheer' && reaction !== 'boo')) {
      callback?.({ ok: false });
      return;
    }
    for (const socketId of hostSockets) io.sockets.sockets.get(socketId)?.emit('game:reaction', reaction);
    callback?.({ ok: true });
  });

  socket.on('host:set-timing', (value: unknown, callback?: (result: { ok: boolean; error?: string }) => void) => {
    if (!requireHost(socket)) return callback?.({ ok: false, error: 'Host permission required.' });
    callback?.(game.setTiming(value));
  });
  socket.on('host:set-round-count', (value: unknown, callback?: (result: { ok: boolean; error?: string }) => void) => {
    if (!requireHost(socket)) return callback?.({ ok: false, error: 'Host permission required.' });
    callback?.(game.setRoundCount(value));
  });
  socket.on('host:set-bonus-count', (value: unknown, callback?: (result: { ok: boolean; error?: string }) => void) => {
    if (!requireHost(socket)) return callback?.({ ok: false, error: 'Host permission required.' });
    callback?.(game.setBonusCount(value));
  });
  socket.on('host:start-game', (callback?: (result: { ok: boolean; error?: string }) => void) => {
    if (!requireHost(socket)) return callback?.({ ok: false, error: 'Host permission required.' });
    callback?.(game.startGame());
  });
  socket.on('host:video-ready', (clipId: unknown) => {
    if (requireHost(socket)) game.hostVideoReady(clipId);
  });
  socket.on('host:video-paused', (clipId: unknown) => {
    if (requireHost(socket)) game.hostVideoPaused(clipId);
  });
  socket.on('host:video-ended', (clipId: unknown) => {
    if (requireHost(socket)) game.hostVideoEnded(clipId);
  });
  socket.on('host:video-error', (clipId: unknown) => {
    if (requireHost(socket)) game.hostVideoError(clipId);
  });
  socket.on('host:toggle-pause', (callback?: (result: { ok: boolean; paused: boolean }) => void) => {
    if (!requireHost(socket)) return callback?.({ ok: false, paused: false });
    callback?.(game.togglePause());
  });
  socket.on('host:skip-clip', (callback?: (result: { ok: boolean; error?: string }) => void) => {
    if (!requireHost(socket)) return callback?.({ ok: false, error: 'Host permission required.' });
    callback?.(game.skipCurrentClip());
  });
  socket.on('host:skip-leaderboard', () => {
    if (requireHost(socket)) game.skipLeaderboard();
  });
  socket.on('host:previous-award', (callback?: (result: { ok: boolean }) => void) => {
    const result = requireHost(socket) ? game.previousAward() : { ok: false };
    callback?.(result);
  });
  socket.on('host:play-again', (callback?: (result: { ok: boolean; error?: string }) => void) => {
    if (!requireHost(socket)) return callback?.({ ok: false, error: 'Host permission required.' });
    callback?.(game.playAgain());
  });
  socket.on('host:return-lobby', () => {
    if (requireHost(socket)) game.returnToLobby();
  });
  socket.on('host:remove-player', (playerId: unknown, callback?: (result: { ok: boolean; error?: string }) => void) => {
    if (!requireHost(socket) || typeof playerId !== 'string') return callback?.({ ok: false, error: 'Host permission required.' });
    const result = game.removePlayer(playerId);
    if (result.ok) detachPlayerSessions(playerId, 'removed');
    callback?.(result);
  });
  socket.on('host:dev-add-bot', (callback?: (result: { ok: boolean; error?: string }) => void) => {
    if (!requireHost(socket)) return callback?.({ ok: false, error: 'Host permission required.' });
    callback?.(game.addSimulatedPlayer());
  });
  socket.on('host:dev-advance', () => {
    if (requireHost(socket)) game.devAdvance();
  });

  socket.on('disconnect', () => {
    detachRole(socket.id);
  });
});

app.get('*', (_request, response) => {
  const indexPath = resolve(distDirectory, 'index.html');
  if (existsSync(indexPath)) response.sendFile(indexPath);
  else response.status(503).send('GOAL GUESSR is building. Run npm run build first.');
});

httpServer.listen(port, '0.0.0.0', () => {
  console.log('\n⚽ GOAL GUESSR is ready');
  console.log(`   Host display (this Mac): http://localhost:${port}/host`);
  console.log(`   Player join URL:         ${joinUrl}`);
  console.log(`   Video clips available:   ${clips.filter((clip) => !clip.isBonus).length} regular, ${clips.filter((clip) => clip.isBonus).length} bonus`);
  if (devMode) console.log('   Development controls: ON');
  console.log('');
});
