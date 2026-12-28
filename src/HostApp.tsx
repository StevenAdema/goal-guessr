import { QRCodeSVG } from 'qrcode.react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { GAME_CONFIG, type GamePhase } from '../shared/config.js';
import type { HostGameState, PublicPlayer, VoteRevealPlayer } from '../shared/types.js';
import { useHostAudio } from './lib/audio';
import { secondsLeft, useNow } from './lib/helpers';
import { FootballGraphic, Icon, Logo, PhaseWipe, PlayerChip, SectionLabel, ShirtAvatar } from './ui';

type FrameVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: (now: number, metadata: { mediaTime: number }) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

type Ack = { ok: boolean; error?: string };

function Countdown({ endsAt }: { endsAt: number | null }) {
  const now = useNow(50);
  const value = endsAt ? Math.max(1, Math.ceil((endsAt - now) / 1000)) : null;
  return <div className="countdown-overlay">{value ? <motion.span key={value} className="countdown-number" initial={{ scale: 1.35, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>{value}</motion.span> : <div className="buffering"><span className="spinner" />BUFFERING THE REPLAY</div>}</div>;
}

function HostVideo({ state, socket, muted, volume }: { state: HostGameState; socket: Socket | null; muted: boolean; volume: number }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const pauseCancelRef = useRef<(() => void) | null>(null);
  const pauseSentRef = useRef(false);
  const lastActionRef = useRef('');
  const stateRef = useRef(state);
  const [playBlocked, setPlayBlocked] = useState(false);
  stateRef.current = state;
  const clip = state.currentClip;
  const visible = ['COUNTDOWN', 'VIDEO_PLAYING', 'VOTING', 'VIDEO_RESUMING'].includes(state.phase);

  const stopPauseMonitor = useCallback(() => {
    pauseCancelRef.current?.();
    pauseCancelRef.current = null;
  }, []);

  const notifyPause = useCallback(() => {
    const current = stateRef.current;
    if (!current.currentClip || pauseSentRef.current || current.paused || current.phase !== 'VIDEO_PLAYING') return;
    pauseSentRef.current = true;
    stopPauseMonitor();
    videoRef.current?.pause();
    socket?.emit('host:video-paused', current.currentClip.id);
  }, [socket, stopPauseMonitor]);

  const beginPauseMonitor = useCallback(() => {
    const media = videoRef.current as FrameVideo | null;
    const activeClip = stateRef.current.currentClip;
    if (!media || !activeClip) return;
    stopPauseMonitor();
    const check = (mediaTime = media.currentTime) => {
      if (stateRef.current.phase !== 'VIDEO_PLAYING' || stateRef.current.paused) return true;
      if (mediaTime >= activeClip.pauseAt - 0.012) {
        notifyPause();
        return true;
      }
      return false;
    };
    if (media.requestVideoFrameCallback) {
      let handle = 0;
      const frame = (_now: number, metadata: { mediaTime: number }) => {
        if (!check(metadata.mediaTime)) handle = media.requestVideoFrameCallback?.(frame) ?? 0;
      };
      handle = media.requestVideoFrameCallback(frame);
      pauseCancelRef.current = () => media.cancelVideoFrameCallback?.(handle);
      return;
    }
    let frameId = 0;
    const frame = () => {
      if (!check()) frameId = requestAnimationFrame(frame);
    };
    frameId = requestAnimationFrame(frame);
    pauseCancelRef.current = () => cancelAnimationFrame(frameId);
  }, [notifyPause, stopPauseMonitor]);

  const attemptPlayback = useCallback(() => {
    const media = videoRef.current;
    const current = stateRef.current;
    const activeClip = current.currentClip;
    if (!media || !activeClip || current.paused || !['VIDEO_PLAYING', 'VIDEO_RESUMING'].includes(current.phase)) return;
    if (media.readyState < HTMLMediaElement.HAVE_METADATA) return;
    const action = `${activeClip.id}:${current.phase}`;
    if (lastActionRef.current !== action) {
      lastActionRef.current = action;
      pauseSentRef.current = false;
      try {
        media.currentTime = current.phase === 'VIDEO_PLAYING' ? 0 : activeClip.pauseAt;
      } catch {
        // A subsequent canplay event will retry after metadata becomes available.
        return;
      }
    }
    void media.play().then(() => {
      setPlayBlocked(false);
      if (stateRef.current.phase === 'VIDEO_PLAYING') beginPauseMonitor();
    }).catch(() => setPlayBlocked(true));
  }, [beginPauseMonitor]);

  useEffect(() => {
    const media = videoRef.current;
    if (!media || !clip) return;
    stopPauseMonitor();
    pauseSentRef.current = false;
    lastActionRef.current = '';
    setPlayBlocked(false);
    media.pause();
    media.load();
  }, [clip?.id, stopPauseMonitor]);

  useEffect(() => {
    if (!clip) return;
    const timeout = window.setTimeout(() => {
      const current = stateRef.current;
      if (current.phase === 'COUNTDOWN' && !current.countdownEndsAt && current.currentClip?.id === clip.id) {
        socket?.emit('host:video-error', clip.id);
      }
    }, GAME_CONFIG.videoLoadTimeoutMs);
    return () => window.clearTimeout(timeout);
  }, [clip?.id, socket]);

  useEffect(() => {
    const media = videoRef.current;
    if (!media) return;
    if (state.paused) {
      stopPauseMonitor();
      media.pause();
    } else {
      attemptPlayback();
    }
  }, [attemptPlayback, state.paused, state.phase, state.currentClip?.id, stopPauseMonitor]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.volume = volume;
  }, [volume]);

  useEffect(() => () => stopPauseMonitor(), [stopPauseMonitor]);

  useEffect(() => {
    if (!state.nextClip) return;
    const preload = document.createElement('link');
    preload.rel = 'preload';
    preload.as = 'video';
    preload.href = state.nextClip.videoUrl;
    document.head.appendChild(preload);
    return () => preload.remove();
  }, [state.nextClip?.id, state.nextClip?.videoUrl]);

  if (!clip) return null;
  return (
    <div className={`tv-video-stage ${visible ? 'video-visible' : ''}`}>
      <video
        ref={videoRef}
        className="tv-video"
        src={clip.videoUrl}
        preload="auto"
        playsInline
        muted={muted}
        onCanPlay={() => {
          const current = stateRef.current;
          if (current.phase === 'COUNTDOWN' && !current.countdownEndsAt) socket?.emit('host:video-ready', clip.id);
          attemptPlayback();
        }}
        onLoadedMetadata={() => {
          const current = stateRef.current;
          const media = videoRef.current;
          if (media && media.duration && current.currentClip && media.duration <= current.currentClip.pauseAt) socket?.emit('host:video-error', clip.id);
          attemptPlayback();
        }}
        onTimeUpdate={() => {
          const current = stateRef.current;
          if (current.phase === 'VIDEO_PLAYING' && current.currentClip && videoRef.current && videoRef.current.currentTime >= current.currentClip.pauseAt - 0.012) notifyPause();
        }}
        onEnded={() => {
          const current = stateRef.current;
          if (current.phase === 'VIDEO_RESUMING') socket?.emit('host:video-ended', clip.id);
          if (current.phase === 'VIDEO_PLAYING') socket?.emit('host:video-error', clip.id);
        }}
        onError={() => { socket?.emit('host:video-error', clip.id); }}
      />
      {playBlocked && <button className="video-unlock" onClick={attemptPlayback}><Icon name="play" /> PLAY CLIP</button>}
      {state.paused && visible && <div className="paused-overlay"><Icon name="pause" size={38} /> GAME PAUSED</div>}
    </div>
  );
}

function LobbyScreen({ state, onRoundCount, onTiming, onStart, onRemove, audioUnlock }: {
  state: HostGameState;
  onRoundCount: (value: number | 'all') => void;
  onTiming: (voteSeconds: number, leaderboardSeconds: number) => void;
  onStart: () => void;
  onRemove: (id: string) => void;
  audioUnlock: () => void;
}) {
  const canStart = state.availableClips > 0 && state.players.some((player) => player.connected);
  return <div className="lobby-screen">
    <div className="stadium-lights" aria-hidden="true" />
    <div className="lobby-topbar"><span className="lobby-topbar-title"><i /> MATCH LOBBY</span><span>LOCAL PLAY <b> / </b> 1–15 PLAYERS</span></div>
    <section className="lobby-brand">
      <FootballGraphic className="lobby-football" />
      <div className="lobby-brand-copy"><p className="lobby-kicker">OCRSL PRESENTS...</p><Logo /><p className="tagline">PREDICT THE FINISH.<br /><strong>BEAT THE ROOM.</strong></p><div className="clip-counter"><Icon name="tv" size={19} /> <b>{state.availableClips}</b> REPLAY CLIPS READY</div></div>
    </section>
    <section className="join-panel angular-panel">
      <SectionLabel>JOIN THE MATCH</SectionLabel>
      <div className="join-panel-heading"><span>01</span><b>GET<br />CONNECTED</b></div>
      <div className="qr-frame"><QRCodeSVG value={state.joinUrl} size={176} bgColor="#f2f5fa" fgColor="#07152f" level="M" includeMargin /></div>
      <div className="join-url">{state.joinUrl.replace(/^https?:\/\//, '')}</div>
      <p>SCAN WITH YOUR PHONE<br />AND PICK A NAME</p>
    </section>
    <section className="squad-panel angular-panel">
      <div className="squad-heading"><span><Icon name="users" /> THE SQUAD</span><b>{String(state.players.length).padStart(2, '0')}<small> / {GAME_CONFIG.maxPlayers}</small></b></div>
      <div className="lobby-players">
        <AnimatePresence initial={false}>{state.players.map((player) => <motion.div className="lobby-player" key={player.id} initial={{ opacity: 0, scale: 0.72, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.7 }} layout>
          <ShirtAvatar avatar={player.avatar} name={player.name} size="lg" /><span>{player.name}</span>{player.simulated && <i>BOT</i>}
          <button className="remove-player" title={`Remove ${player.name}`} aria-label={`Remove ${player.name}`} onClick={() => onRemove(player.id)}><Icon name="close" size={15} /></button>
        </motion.div>)}</AnimatePresence>
        {!state.players.length && <div className="empty-squad"><div className="empty-pitch" aria-hidden="true"><i /><i /><i /><i /><i /></div><span>WAITING FOR PLAYERS</span><small>SCAN THE CODE TO JOIN THE SQUAD</small></div>}
      </div>
    </section>
    <section className="start-panel">
      <SectionLabel>MATCH SETUP</SectionLabel>
      <div className="round-label">SELECT ROUNDS <span> / </span> {state.selectedRoundCount === 'all' ? 'ALL AVAILABLE' : state.selectedRoundCount}</div>
      <div className="round-selector">{GAME_CONFIG.roundOptions.map((rounds) => <button key={rounds} disabled={rounds > state.availableClips} className={state.selectedRoundCount === rounds ? 'selected' : ''} onClick={() => onRoundCount(rounds)}>{rounds}</button>)}<button className={state.selectedRoundCount === 'all' ? 'selected all-rounds' : 'all-rounds'} disabled={!state.availableClips} onClick={() => onRoundCount('all')}>ALL<br /><small>{state.availableClips}</small></button></div>
      <div className="timing-settings"><label>VOTING <select value={state.voteDurationMs / 1000} onChange={(e) => onTiming(Number(e.target.value), state.leaderboardDurationMs / 1000)}>{[5, 10, 15, 20, 30].map(n => <option key={n} value={n}>{n} seconds</option>)}</select></label><label>TABLE <select value={state.leaderboardDurationMs / 1000} onChange={(e) => onTiming(state.voteDurationMs / 1000, Number(e.target.value))}>{[3, 5, 7, 10, 15].map(n => <option key={n} value={n}>{n} seconds</option>)}</select></label></div>
      <button className="start-match" disabled={!canStart} onClick={() => { audioUnlock(); onStart(); }}><span>START MATCH</span><Icon name="play" size={27} /></button>
      {!state.availableClips && <div className="lobby-warning">ADD VALID <b>g_</b> OR <b>m_</b> MP4 FILES TO <b>data/videos</b> TO PLAY.</div>}
    </section>
    <div className="lobby-footer" aria-hidden="true"><span>GOAL PANIC! <b> / </b> MATCH SETUP</span><span></span></div>
  </div>;
}

function VoteHud({ state }: { state: HostGameState }) {
  const now = useNow(50);
  const seconds = secondsLeft(state.deadlineAt, now);
  const pct = state.deadlineAt ? Math.max(0, Math.min(100, ((state.deadlineAt - now) / state.voteDurationMs) * 100)) : 0;
  return <div className="vote-hud">
    <div className="broadcast-top"><span>ROUND {state.roundIndex + 1} / {state.totalRounds}</span><strong>PREDICT THE SHOT</strong><span>{state.voteCount} / {state.eligibleVoteCount} VOTES</span></div>
    <div className="vote-countdown"><b>{seconds}</b><span>SECONDS</span></div>
    <div className="vote-progress"><i style={{ width: `${pct}%` }} /></div>
    <div className="frozen-caption"><span>{state.currentClip?.playerName}</span> HAS PULLED THE TRIGGER</div>
  </div>;
}

function RevealColumn({ label, players, side }: { label: string; players: VoteRevealPlayer[]; side: 'goal' | 'miss' }) {
  return <div className={`reveal-column reveal-${side}`}><div className="reveal-title"><Icon name={side === 'goal' ? 'goal' : 'miss'} size={40} /><span>{label}</span><b>{players.length}</b></div><div className="reveal-player-list">{players.length ? players.map((player, index) => <motion.div key={player.id} initial={{ opacity: 0, x: side === 'goal' ? -30 : 30 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: index * 0.09 }}><PlayerChip player={player} /></motion.div>) : <div className="none-picked">NO TAKERS</div>}</div></div>;
}

function VoteReveal({ state }: { state: HostGameState }) {
  const reveal = state.reveal;
  if (!reveal) return null;
  return <div className="reveal-screen"><div className="reveal-header"><span>THE ROOM HAS DECIDED</span><b>NO SPOILERS. YET.</b></div><div className="reveal-split"><RevealColumn side="goal" label="GOAL" players={reveal.goal} /><RevealColumn side="miss" label="NO GOAL" players={reveal.noGoal} /></div>{reveal.noVote.length > 0 && <div className="no-vote-row"><span>NO PREDICTION</span>{reveal.noVote.map((player) => <PlayerChip key={player.id} player={player} compact />)}</div>}</div>;
}

function RoundResult({ state }: { state: HostGameState }) {
  const outcome = state.result?.outcome;
  const winners = state.result?.winners ?? [];
  return <div className={`round-result-screen ${outcome === 'goal' ? 'result-goal' : 'result-miss'}`}><div className="result-burst" /><div className="result-kicker">THE VERDICT</div><motion.h1 initial={{ scale: 0.45, rotate: -6, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 320, damping: 17 }}>{outcome === 'goal' ? 'GOAL!' : 'NO GOAL!'}</motion.h1><div className="point-winners"><span>{winners.length ? 'POINTS TO' : 'NO POINTS THIS ROUND'}</span><div>{winners.map((player) => <PlayerChip key={player.id} player={player} />)}</div></div></div>;
}

function Leaderboard({ state, final = false }: { state: HostGameState; final?: boolean }) {
  const now = useNow(50);
  const remaining = state.paused ? state.leaderboardRemainingMs : state.leaderboardDeadlineAt ? state.leaderboardDeadlineAt - now : 0;
  const progress = Math.max(0, Math.min(100, ((remaining ?? 0) / state.leaderboardDurationMs) * 100));
  const players = state.players;
  const topCount = players.length < 6 ? 1 : Math.min(3, players.length);
  const bottomCount = players.length < 7 ? 1 : 3;
  return <div className={`leaderboard-screen ${final ? 'leaderboard-final' : ''}`}><div className="league-header"><div><span>{final ? 'FULL TIME' : `ROUND ${state.roundIndex + 1} COMPLETE`}</span><h2>{final ? 'FINAL LEAGUE TABLE' : 'THE TABLE'}</h2></div>{!final && <div className="next-round">NEXT ROUND<br /><b>{state.roundIndex + 2} / {state.totalRounds}</b></div>}</div><div className="league-table"><div className="league-row league-columns"><span>POS</span><span>MOVE</span><span>PLAYER</span><span>CORRECT</span><span>MISSED</span><span>PTS</span></div>{players.map((player, index) => {
    const movement = player.previousRank - player.rank;
    const champion = final && player.rank === 1;
    const relegated = final && !champion && player.score === players[players.length - 1]?.score;
    return <motion.div className={`league-row ${index < topCount ? 'top-zone' : ''} ${index >= players.length - bottomCount ? 'bottom-zone' : ''}`} layout key={player.id} transition={{ type: 'spring', stiffness: 260, damping: 26 }}><b className="position">{player.rank}</b><span className={`movement ${movement > 0 ? 'up' : movement < 0 ? 'down' : ''}`}>{movement > 0 ? `▲ ${movement}` : movement < 0 ? `▼ ${Math.abs(movement)}` : '—'}</span><span className="table-player"><ShirtAvatar avatar={player.avatar} name={player.name} size="sm" /><span className="table-player-name">{player.name}</span>{champion && <span className="table-award champion"><Icon name="trophy" size={18} /> CHAMPION</span>}{relegated && <span className="table-award relegated"><span aria-hidden="true">▼</span> RELEGATED</span>}</span><span>{player.correct}</span><span>{player.incorrect + player.missed}</span><strong>{player.score}</strong></motion.div>;
  })}</div>{!final && <div className="leaderboard-timer" role="progressbar" aria-label="Time until next screen" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><div className="leaderboard-timer-label"><span>{state.paused ? 'PAUSED' : state.roundIndex + 1 >= state.totalRounds ? 'FINAL RESULTS UP NEXT' : 'NEXT CLIP'}</span><span>{Math.ceil(Math.max(0, remaining ?? 0) / 1000)}s</span></div><div className="leaderboard-timer-track"><div style={{ width: `${progress}%` }} /></div></div>}</div>;
}

function FinalResults({ state, onPlayAgain, onLobby }: { state: HostGameState; onPlayAgain: () => void; onLobby: () => void }) {
  const winners = state.players.filter((player) => player.rank === 1);
  return <div className="final-results"><div className="confetti confetti-a" /><div className="confetti confetti-b" /><div className="winner-presentation"><Icon name="trophy" size={95} /><span>CHAMPION{winners.length > 1 ? 'S' : ''}</span><div className="winner-list">{winners.map((winner) => <motion.div key={winner.id} initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }}><ShirtAvatar avatar={winner.avatar} name={winner.name} size="lg" /><b>{winner.name}</b><strong>{winner.score}<small> / {state.totalRounds}</small></strong><i>{state.totalRounds ? Math.round((winner.correct / state.totalRounds) * 100) : 0}% ACCURACY</i></motion.div>)}</div></div><div className="match-highlights">{state.highlights.map((highlight) => <div key={highlight}>{highlight}</div>)}</div><Leaderboard state={state} final /><div className="final-actions"><button className="start-match" onClick={onPlayAgain}><span>PLAY AGAIN</span><Icon name="play" /></button><button className="outlined-action" onClick={onLobby}>RETURN TO LOBBY</button></div></div>;
}

function HostToolbar({ state, muted, volume, onMute, onVolume, onFullscreen, onPause, onSkip, onSkipBoard, onLobby }: {
  state: HostGameState; muted: boolean; volume: number; onMute: () => void; onVolume: (value: number) => void; onFullscreen: () => void; onPause: () => void; onSkip: () => void; onSkipBoard: () => void; onLobby: () => void;
}) {
  const active = state.phase !== 'LOBBY' && state.phase !== 'FINAL_RESULTS';
  return <aside className="host-toolbar"><button title={muted ? 'Unmute sound' : 'Mute sound'} onClick={onMute}><Icon name={muted ? 'mute' : 'sound'} /></button><input aria-label="Host volume" type="range" min="0" max="1" step="0.05" value={volume} onChange={(event) => onVolume(Number(event.target.value))} /><button title="Fullscreen" onClick={onFullscreen}><Icon name="fullscreen" /></button>{active && <><button title={state.paused ? 'Resume game' : 'Pause game'} onClick={onPause}><Icon name={state.paused ? 'play' : 'pause'} /></button><button title="Skip this broken clip" onClick={onSkip}><Icon name="skip" /></button></>}{state.phase === 'LEADERBOARD' && <button className="toolbar-text" onClick={onSkipBoard}>NEXT</button>}{active && <button className="toolbar-exit" onClick={onLobby}>LOBBY</button>}</aside>;
}

export function HostApp() {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [state, setState] = useState<HostGameState | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(0.55);
  const audio = useHostAudio();
  const lastPhase = useRef<GamePhase | null>(null);
  const lastPlayerCount = useRef(0);
  const now = useNow(100);

  useEffect(() => {
    const connection = io({ reconnection: true, reconnectionDelay: 500, reconnectionDelayMax: 2500, timeout: 8000 });
    setSocket(connection);
    const register = async () => {
      try {
        const response = await fetch('/api/host-token', { cache: 'no-store' });
        if (!response.ok) throw new Error('Open this screen at http://localhost:3000/host on the computer running the game.');
        const { token } = await response.json() as { token: string };
        connection.emit('host:register', { token }, (result: Ack) => {
          if (!result.ok) setAccessError(result.error ?? 'Host access was rejected.');
          else setAccessError(null);
        });
      } catch (error) {
        setAccessError(error instanceof Error ? error.message : 'Host access could not be established.');
      }
    };
    connection.on('connect', register);
    connection.on('game:state', (next: HostGameState) => setState(next));
    connection.on('connect_error', () => setAccessError('Trying to reconnect to the game server…'));
    return () => { connection.disconnect(); };
  }, []);

  useEffect(() => {
    if (!state) return;
    const phaseChanged = lastPhase.current !== state.phase;
    if (phaseChanged) {
      lastPhase.current = state.phase;
      if (state.phase === 'VOTING') audio.play('open');
      if (state.phase === 'VOTE_REVEAL') audio.play('close');
      if (state.phase === 'ROUND_RESULT') audio.play('score');
      if (state.phase === 'FINAL_RESULTS') audio.play('winner');
    }
    if (state.phase === 'LOBBY' && state.players.length > lastPlayerCount.current) audio.play('join');
    lastPlayerCount.current = state.players.length;
  }, [audio, state]);

  useEffect(() => {
    if (state?.phase !== 'COUNTDOWN' || !state.countdownEndsAt) return;
    let previous = -1;
    const tick = () => {
      const seconds = Math.ceil((state.countdownEndsAt! - Date.now()) / 1000);
      if (seconds > 0 && seconds !== previous) { previous = seconds; audio.play('count'); }
    };
    tick();
    const interval = window.setInterval(tick, 80);
    return () => window.clearInterval(interval);
  }, [audio, state?.countdownEndsAt, state?.phase]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const call = useCallback((event: string, payload?: unknown) => {
    if (!socket) return;
    const callback = (result: Ack) => { if (!result.ok && result.error) setToast(result.error); };
    if (payload === undefined) socket.emit(event, callback);
    else socket.emit(event, payload, callback);
  }, [socket]);

  const returnLobby = () => {
    if (!socket || !state) return;
    if (state.phase !== 'LOBBY' && state.phase !== 'FINAL_RESULTS' && !window.confirm('Return to the lobby and abandon this match? Scores will reset.')) return;
    socket.emit('host:return-lobby');
  };
  const fullscreen = () => { void document.documentElement.requestFullscreen?.().catch(() => undefined); };

  if (accessError && !state) return <div className="host-access-error"><Logo /><h1>HOST DISPLAY LOCKED</h1><p>{accessError}</p><code>http://localhost:3000/host</code></div>;
  if (!state) return <div className="host-loading"><Logo compact /><span className="spinner" /> CONNECTING TO MATCH CONTROL…</div>;

  let screen: React.ReactNode;
  if (state.phase === 'LOBBY') screen = <LobbyScreen state={state} audioUnlock={audio.unlock} onRoundCount={(value) => call('host:set-round-count', value)} onTiming={(voteSeconds, leaderboardSeconds) => call('host:set-timing', { voteSeconds, leaderboardSeconds })} onStart={() => call('host:start-game')} onRemove={(id) => call('host:remove-player', id)} />;
  else if (state.phase === 'COUNTDOWN') screen = <div className="video-phase-overlay"><div className="video-topline">ROUND {state.roundIndex + 1} OF {state.totalRounds}</div><div className="shooter-card"><span>UP NEXT</span><b>{state.currentClip?.playerName}</b></div><Countdown endsAt={state.countdownEndsAt} /></div>;
  else if (state.phase === 'VIDEO_PLAYING') screen = <div className="video-playing-label"><span>ROUND {state.roundIndex + 1} / {state.totalRounds}</span><b>{state.currentClip?.playerName}</b></div>;
  else if (state.phase === 'VOTING') screen = <VoteHud state={state} />;
  else if (state.phase === 'VOTE_REVEAL') screen = <VoteReveal state={state} />;
  else if (state.phase === 'VIDEO_RESUMING') screen = <div className="resume-overlay"><span></span><b>WATCH THE REPLAY</b></div>;
  else if (state.phase === 'ROUND_RESULT') screen = <RoundResult state={state} />;
  else if (state.phase === 'LEADERBOARD') screen = <Leaderboard state={state} />;
  else screen = <FinalResults state={state} onPlayAgain={() => call('host:play-again')} onLobby={returnLobby} />;

  return <div className="host-app">
    <HostVideo state={state} socket={socket} muted={muted} volume={volume} />
    <PhaseWipe phaseKey={state.phase}>{screen}</PhaseWipe>
    <HostToolbar state={state} muted={muted} volume={volume} onMute={() => { const next = !muted; setMuted(next); audio.setMuted(next); }} onVolume={(next) => { setVolume(next); audio.setVolume(next); }} onFullscreen={fullscreen} onPause={() => call('host:toggle-pause')} onSkip={() => call('host:skip-clip')} onSkipBoard={() => socket?.emit('host:skip-leaderboard')} onLobby={returnLobby} />
    {state.devMode && <div className="dev-controls"><span>DEV</span><button onClick={() => call('host:dev-add-bot')}>+ BOT</button><button onClick={() => socket?.emit('host:dev-advance')}>ADVANCE</button><small>{secondsLeft(state.deadlineAt ?? state.countdownEndsAt, now)}s</small></div>}
    {toast && <motion.div className="host-toast" initial={{ y: -20, opacity: 0 }} animate={{ y: 0, opacity: 1 }}>{toast}</motion.div>}
  </div>;
}
