import { QRCodeSVG } from 'qrcode.react';
import { motion, useIsPresent } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { io, type Socket } from 'socket.io-client';
import { GAME_CONFIG, type GamePhase, type Reaction } from '../shared/config.js';
import type { AwardView, HostGameState, PublicPlayer, VoteRevealPlayer } from '../shared/types.js';
import { useHostAudio } from './lib/audio';
import { secondsLeft, useNow } from './lib/helpers';
import { finalTableDesignation } from './lib/standings';
import { describeTableMovements, movementPage, MAX_MOVEMENTS_PER_PAGE } from './lib/table-movements';
import { FootballGraphic } from './FootballGraphic';
import { Icon, Logo, PHASE_WIPE_MS, PhaseWipe, PlayerChip, SectionLabel, ShirtAvatar } from './ui';

type FrameVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: (now: number, metadata: { mediaTime: number }) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

type Ack = { ok: boolean; error?: string };

// Each volume is a fraction of the host slider level, from 0 to 1.
const CLIP_VOLUME = 1.0;
const EFFECTS_VOLUME = 0.9;
const BACKGROUND_MUSIC_VOLUME = 0.75;

const musicPhases: readonly GamePhase[] = [
  'LOBBY', 'GAME_OVER', 'AWARD_RELEGATED', 'AWARD_HOT_STREAK', 'AWARD_CLAIRVOYENT', 'FINAL_RESULTS',
];
const musicUrl = new URL('../data/sounds/cute_bossa_nova.ogg', import.meta.url).href;

function HostMusic({ muted, volume }: { muted: boolean; volume: number }) {
  const track = useRef<HTMLAudioElement>(null);
  const [blocked, setBlocked] = useState(false);

  const play = useCallback(() => {
    const media = track.current;
    if (!media || media.muted || !media.paused) return;
    void media.play().catch((error) => {
      if (error.name === 'NotAllowedError') setBlocked(true);
    });
  }, []);

  useLayoutEffect(() => {
    track.current!.volume = volume;
  }, [volume]);

  useLayoutEffect(() => {
    const media = track.current!;
    if (muted) return;
    play();
    return () => media.pause();
  }, [muted, play]);

  useEffect(() => {
    if (!blocked || muted) return;
    window.addEventListener('click', play);
    window.addEventListener('keydown', play);
    return () => {
      window.removeEventListener('click', play);
      window.removeEventListener('keydown', play);
    };
  }, [blocked, muted, play]);

  return <>
    <audio ref={track} src={musicUrl} muted={muted} loop preload="none" onPlaying={() => setBlocked(false)} />
    {blocked && !muted && <button className="host-audio-notice" onClick={play}>PLAY MUSIC</button>}
  </>;
}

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
  const visible = ['COUNTDOWN', 'VIDEO_PLAYING', 'VOTING', 'VOTE_REVEAL', 'VIDEO_FADE_IN', 'VIDEO_RESUMING'].includes(state.phase);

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
      try {
        media.currentTime = current.phase === 'VIDEO_PLAYING' ? 0 : activeClip.pauseAt;
        lastActionRef.current = action;
        pauseSentRef.current = false;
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

  const syncVideoState = useCallback(() => {
    const media = videoRef.current;
    const current = stateRef.current;
    const activeClip = current.currentClip;
    if (!media || !activeClip) return;
    if (['VOTING', 'VOTE_REVEAL', 'VIDEO_FADE_IN'].includes(current.phase) && media.readyState >= HTMLMediaElement.HAVE_METADATA) {
      media.pause();
      if (Math.abs(media.currentTime - activeClip.pauseAt) > .15) {
        try { media.currentTime = activeClip.pauseAt; } catch { /* Retry when the media is ready. */ }
      }
    }
    if (!current.paused && current.phase === 'COUNTDOWN' && !current.countdownEndsAt && media.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      socket?.emit('host:video-ready', activeClip.id);
    }
  }, [socket]);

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
    if (!clip || state.paused) return;
    const timeout = window.setTimeout(() => {
      const current = stateRef.current;
      if (!current.paused && current.phase === 'COUNTDOWN' && !current.countdownEndsAt && current.currentClip?.id === clip.id) {
        socket?.emit('host:video-error', clip.id);
      }
    }, GAME_CONFIG.videoLoadTimeoutMs);
    return () => window.clearTimeout(timeout);
  }, [clip?.id, socket, state.paused]);

  useEffect(() => {
    const media = videoRef.current;
    if (!media) return;
    syncVideoState();
    if (state.paused) {
      stopPauseMonitor();
      media.pause();
    } else {
      attemptPlayback();
    }
  }, [attemptPlayback, state.paused, state.phase, state.currentClip?.id, stopPauseMonitor, syncVideoState]);

  useLayoutEffect(() => {
    if (videoRef.current) videoRef.current.volume = volume;
  }, [volume, clip?.id]);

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
          syncVideoState();
          attemptPlayback();
        }}
        onLoadedMetadata={() => {
          const current = stateRef.current;
          const media = videoRef.current;
          if (media && media.duration && current.currentClip && media.duration <= current.currentClip.pauseAt) socket?.emit('host:video-error', clip.id);
          syncVideoState();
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

function LobbyScreen({ state, onRoundCount, onBonusCount, onTiming, onStart, onRemove, audioUnlock }: {
  state: HostGameState;
  onRoundCount: (value: number | 'all') => void;
  onBonusCount: (value: number) => void;
  onTiming: (voteSeconds: number, leaderboardSeconds: number) => void;
  onStart: () => void;
  onRemove: (id: string) => void;
  audioUnlock: () => void;
}) {
  const canStart = (state.availableClips > 0 || state.selectedBonusCount > 0) && state.players.some((player) => player.connected);
  const lineup = useRef<(string | null)[]>(Array(15).fill(null));
  const ids = new Set(state.players.map((player) => player.id));
  lineup.current = lineup.current.map((id) => id && ids.has(id) ? id : null);
  for (const player of state.players) {
    if (lineup.current.includes(player.id)) continue;
    const available = lineup.current.map((id, index) => id === null && index < 11 ? index : -1).filter((index) => index >= 0);
    const index = available.length ? available[Math.floor(Math.random() * available.length)] : lineup.current.findIndex((id) => id === null);
    if (index >= 0) lineup.current[index] = player.id;
  }
  const positions = [[20,10],[50,10],[80,10],[20,32],[50,32],[80,32],[12,57],[37,57],[63,57],[88,57],[50,81]];
  const playerAt = (index: number) => state.players.find((player) => player.id === lineup.current[index]);
  const lineupSpot = (index: number) => {
    const player = playerAt(index);
    return <motion.div className={`formation-spot ${player ? 'occupied' : ''}`} key={player?.id ?? `empty-${index}`} initial={{ opacity: 0, scale: .8 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: .25 }}>
      {player ? <><ShirtAvatar avatar={player.avatar} name={player.name} size="lg" /><span title={player.name}>{player.name}</span><button className="remove-player" title={`Remove ${player.name}`} aria-label={`Remove ${player.name}`} onClick={() => onRemove(player.id)}><Icon name="close" size={14} /></button></> : <span className="formation-empty" aria-label="Empty position" />}
    </motion.div>;
  };
  return <div className="lobby-screen">
    <div className="stadium-lights" aria-hidden="true" />
    <div className="lobby-topbar"><span className="lobby-topbar-title"><i /> MATCH LOBBY</span><span>LOCAL PLAY <b> / </b> 1–15 PLAYERS</span></div>
    <section className="lobby-brand">
      <FootballGraphic className="lobby-football" />
      <div className="lobby-brand-copy"><Logo /><p className="lobby-subtitle">A video trivia game for OCRSL friends</p></div>
    </section>
    <section className="join-panel angular-panel">
      <div className="lobby-panel-heading join-panel-title"><span><Icon name="wifi" /> JOIN THE MATCH</span></div>
      <div className="qr-frame"><QRCodeSVG value={state.joinUrl} size={176} bgColor="#f2f5fa" fgColor="#07152f" level="M" includeMargin /></div>
      <div className="join-url">{state.joinUrl.replace(/^https?:\/\//, '')}</div>
      <p>SCAN TO JOIN</p>
    </section>
    <section className="squad-panel angular-panel">
      <div className="lobby-panel-heading"><span><Icon name="users" /> STARTING LINEUP</span><b>{String(state.players.length).padStart(2, '0')}<small> / {GAME_CONFIG.maxPlayers}</small></b></div>
      <div className="formation-pitch">{positions.map(([x,y], index) => <div className="formation-position" key={index} style={{ left: `${x}%`, top: `${y}%` }}>{lineupSpot(index)}</div>)}</div>
      <div className="formation-bench"><span>BENCH</span>{[11,12,13,14].map(lineupSpot)}</div>
    </section>
    <section className="start-panel">
      <SectionLabel>MATCH SETUP</SectionLabel>
      <div className="round-label">REGULAR ROUNDS <span> / </span> {state.selectedRoundCount === 'all' ? 'ALL AVAILABLE' : state.selectedRoundCount}</div>
      <div className="round-selector">{GAME_CONFIG.roundOptions.map((rounds) => <button key={rounds} disabled={rounds > state.availableClips} className={state.selectedRoundCount === rounds ? 'selected' : ''} onClick={() => onRoundCount(rounds)}>{rounds}</button>)}<button className={state.selectedRoundCount === 'all' ? 'selected all-rounds' : 'all-rounds'} disabled={!state.availableClips} onClick={() => onRoundCount('all')}>ALL<br /><small>{state.availableClips}</small></button></div>
      <div className="timing-settings"><label>BONUS ROUNDS <select aria-label="Bonus rounds" value={state.selectedBonusCount} onChange={(e) => onBonusCount(Number(e.target.value))}>{Array.from({ length: GAME_CONFIG.maxBonusClips + 1 }, (_, n) => <option key={n} value={n} disabled={n > state.availableBonusClips}>{n}</option>)}</select></label><label>VOTING <select value={state.voteDurationMs / 1000} onChange={(e) => onTiming(Number(e.target.value), state.leaderboardDurationMs / 1000)}>{[5, 10, 15, 20, 30].map(n => <option key={n} value={n}>{n} seconds</option>)}</select></label><label>TABLE <select value={state.leaderboardDurationMs / 1000} onChange={(e) => onTiming(state.voteDurationMs / 1000, Number(e.target.value))}>{[3, 5, 7, 10, 15].map(n => <option key={n} value={n}>{n} seconds</option>)}</select></label></div>
      <button className="start-match" disabled={!canStart} onClick={() => { audioUnlock(); onStart(); }}><span>START MATCH</span><Icon name="play" size={27} /></button>
      {!state.availableClips && !state.selectedBonusCount && <div className="lobby-warning">{state.availableBonusClips ? 'SELECT BONUS ROUNDS OR ADD REGULAR CLIPS.' : <>ADD VALID <b>g_</b>, <b>m_</b>, <b>b_g_</b> OR <b>b_m_</b> MP4 FILES TO <b>data/videos</b>.</>}</div>}
    </section>
    <div className="lobby-footer" aria-hidden="true"><span>GOAL GUESSR <b> / </b> MATCH SETUP</span><span></span></div>
  </div>;
}

function BonusIntro({ state }: { state: HostGameState }) {
  const now = useNow(50);
  const remaining = state.paused ? state.bonusIntroRemainingMs : state.bonusIntroDeadlineAt ? state.bonusIntroDeadlineAt - now : 0;
  const progress = Math.max(0, Math.min(100, ((remaining ?? 0) / state.voteDurationMs) * 100));
  return <div className="bonus-intro"><div className="bonus-intro-texture" aria-hidden="true" /><div className="bonus-intro-top"><span>GOAL GUESSR <b>/</b> BONUS TIME</span><span>THE STAKES JUST CHANGED</span></div><div className="bonus-intro-main"><motion.div className="bonus-intro-multiplier" initial={{ opacity: 0, scale: .65, rotate: -8 }} animate={{ opacity: 1, scale: 1, rotate: -5 }} transition={{ type: 'spring', stiffness: 260, damping: 20 }}>2<span>×</span></motion.div><motion.div className="bonus-intro-copy" initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: .35 }}><span className="bonus-intro-kicker">BONUS ROUNDS</span><h1>DOUBLE<br />POINTS.</h1><p>THE NEXT <strong>{state.bonusRoundCount} {state.bonusRoundCount === 1 ? 'ROUND IS' : 'ROUNDS ARE'}</strong><br />WORTH TWO POINTS{state.bonusRoundCount === 1 ? '.' : ' EACH.'}</p><div className="bonus-intro-caption">ONE CORRECT GUESS. TWICE THE REWARD.</div></motion.div></div><div className="bonus-intro-footer"><div><span>{state.paused ? 'PAUSED' : 'BONUS ROUND STARTING'}</span><span>{Math.ceil(Math.max(0, remaining ?? 0) / 1000)}s</span></div><div className="bonus-intro-track" role="progressbar" aria-label="Time until bonus rounds" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><i style={{ width: `${progress}%` }} /></div></div></div>;
}

function VoteHud({ state }: { state: HostGameState }) {
  const now = useNow(50);
  const isPresent = useIsPresent();
  const seconds = secondsLeft(state.deadlineAt, now);
  const pct = state.deadlineAt ? Math.max(0, Math.min(100, ((state.deadlineAt - now) / state.voteDurationMs) * 100)) : 0;
  return <div className="vote-hud">
    <div className="broadcast-top">
      <span>ROUND {state.roundIndex + 1} / {state.totalRounds}{state.currentClip?.isBonus && <i className="bonus-round-tag">2× BONUS</i>}</span>
      <strong>PREDICT THE SHOT</strong>
      <div className="vote-counter">
        {state.voteCount} / {state.eligibleVoteCount} VOTES
        {isPresent && !state.paused && state.waitingForPlayerName && (
          <div className="vote-waiting" role="status">Waiting for <bdi>{state.waitingForPlayerName}</bdi> to vote.....</div>
        )}
      </div>
    </div>
    <div className="vote-countdown"><b>{seconds}</b><span>SECONDS</span></div>
    <div className="vote-progress"><i style={{ width: `${pct}%` }} /></div>
    <div className="frozen-caption"><span>{state.currentClip?.playerName}</span> HAS PULLED THE TRIGGER</div>
  </div>;
}

function RevealColumn({ label, players, side, offset }: { label: string; players: VoteRevealPlayer[]; side: 'goal' | 'miss'; offset: number }) {
  return <div className={`reveal-column reveal-${side}`}><div className="reveal-title"><Icon name={side === 'goal' ? 'goal' : 'miss'} size={64} /><span>{label}</span><b>{players.length}</b></div><div className="reveal-player-list">{players.length ? players.map((player, index) => <motion.div className="reveal-entry" key={player.id} initial={{ opacity: 0, y: -35, scale: .95 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: .4, delay: (offset + index) * .5, ease: 'easeOut' }}><PlayerChip player={player} /></motion.div>) : <div className="none-picked">NO TAKERS</div>}</div></div>;
}

function VoteReveal({ state }: { state: HostGameState }) {
  const reveal = state.reveal;
  if (!reveal) return null;
  return <div className="reveal-screen"><div className="reveal-header"><span>THE VOTES ARE IN</span></div><div className="reveal-split"><RevealColumn side="goal" label="GOAL" players={reveal.goal} offset={0} /><RevealColumn side="miss" label="NO GOAL" players={reveal.noGoal} offset={reveal.goal.length} /></div>{reveal.noVote.length > 0 && <div className="no-vote-row"><span>NO PREDICTION</span>{reveal.noVote.map((player, index) => <motion.div className="reveal-entry" key={player.id} initial={{ opacity: 0, y: -25 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .4, delay: (reveal.goal.length + reveal.noGoal.length + index) * .5, ease: 'easeOut' }}><PlayerChip player={player} compact /></motion.div>)}</div>}</div>;
}

function VoteRevealTransition({ state }: { state: HostGameState }) {
  const now = useNow(50);
  const remaining = state.paused ? state.videoFadeRemainingMs : state.videoFadeDeadlineAt ? state.videoFadeDeadlineAt - now : 0;
  const opacity = state.phase === 'VIDEO_FADE_IN' ? Math.max(0, Math.min(1, ((remaining ?? 0) - GAME_CONFIG.videoFadeHoldMs) / GAME_CONFIG.videoFadeDurationMs)) : 1;
  return <div className="vote-reveal-transition" style={{ opacity }}><VoteReveal state={state} /></div>;
}

function CountdownBall({ durationMs, deadlineAt, remainingMs }: {
  durationMs: number;
  deadlineAt: number | null;
  remainingMs: number | null;
}) {
  const ball = useRef<HTMLDivElement>(null);
  // Start after the outgoing screen wipes away and finish at the server's deadline.
  const travelMs = durationMs - PHASE_WIPE_MS;
  useLayoutEffect(() => {
    for (const animation of ball.current?.getAnimations({ subtree: true }) ?? []) {
      if (deadlineAt !== null) {
        animation.startTime = deadlineAt - performance.timeOrigin - travelMs;
      } else {
        animation.pause();
        animation.currentTime = Math.max(0, travelMs - (remainingMs ?? travelMs));
      }
    }
  }, [deadlineAt, remainingMs, travelMs]);

  return <div ref={ball} className="countdown-ball" style={{ '--travel-time': `${travelMs}ms` } as CSSProperties} aria-hidden="true">
    <svg viewBox="0 0 100 100" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
      <circle cx="50" cy="50" r="49" fill="#f2f5fa" />
      <path d="M50 31 68 44 61 65 39 65 32 44Z" />
      {[0, 72, 144, 216, 288].map((angle) => <g key={angle} transform={`rotate(${angle} 50 50)`}>
        <path d="M36 4Q50 -1 64 4L65 13 50 21 35 13Z" />
        <path d="M50 21V31M65 13 81 24" />
      </g>)}
    </svg>
  </div>;
}

function GameOver({ state }: { state: HostGameState }) {
  return <div className="game-over-screen">
    <h1>GAME OVER</h1>
    <p>CALCULATING AWARDS AND WINNER</p>
    <CountdownBall durationMs={state.leaderboardDurationMs} deadlineAt={state.gameOverDeadlineAt} remainingMs={state.gameOverRemainingMs} />
  </div>;
}

function RoundResult({ state }: { state: HostGameState }) {
  const outcome = state.result?.outcome;
  const winners = state.result?.winners ?? [];
  return <div className={`round-result-screen ${outcome === 'goal' ? 'result-goal' : 'result-miss'}`}><div className="result-burst" /><div className="result-kicker">THE VERDICT{state.currentClip?.isBonus ? ' / 2× BONUS ROUND' : ''}</div><motion.h1 initial={{ scale: 0.45, rotate: -6, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 320, damping: 17 }}>{outcome === 'goal' ? 'GOAL!' : 'NO GOAL!'}</motion.h1><div className="point-winners"><span>{winners.length ? `${state.currentClip?.isBonus ? '2 POINTS' : '1 POINT'} TO` : 'NO POINTS THIS ROUND'}</span><div>{winners.map((player) => <PlayerChip key={player.id} player={player} />)}</div></div></div>;
}

function TableMovements({ players, elapsed, duration }: { players: PublicPlayer[]; elapsed: number; duration: number }) {
  const messages = describeTableMovements(players);
  if (!messages.length) messages.push('No changes to the table this round.');
  const list = useRef<HTMLDivElement>(null);
  const [perPage, setPerPage] = useState(MAX_MOVEMENTS_PER_PAGE);
  useLayoutEffect(() => {
    const notes = Array.from(list.current!.children);
    // Leave room for the standings even when long names wrap onto several lines.
    const measure = () => {
      const tallest = Math.max(...notes.map((note) => note.clientHeight));
      const capacity = Math.floor(window.innerHeight * .18 / tallest);
      setPerPage(Math.max(1, Math.min(MAX_MOVEMENTS_PER_PAGE, capacity)));
    };
    const observer = new ResizeObserver(measure);
    notes.forEach((note) => observer.observe(note));
    measure();
    return () => observer.disconnect();
  }, [messages.length]);
  const pages = Math.ceil(messages.length / perPage);
  const page = movementPage(elapsed, duration, messages.length, perPage);
  return <section className={`table-movements ${elapsed >= 0 ? 'table-movements-visible' : ''}`} aria-label="Table movements">
    <div className="table-movements-heading">TABLE MOVEMENTS {pages > 1 && <span>{page + 1} / {pages}</span>}</div>
    {/* Reuse the same grid rows across pages so the table stays still as notes change. */}
    <div ref={list} className="table-movements-list">
      {messages.map((message, index) => <div key={index} className="table-movement"
        style={{ gridRow: index % perPage + 1 }} aria-hidden={Math.floor(index / perPage) !== page}>{message}</div>)}
    </div>
  </section>;
}

function Leaderboard({ state, final = false, revealedCount = 0 }: { state: HostGameState; final?: boolean; revealedCount?: number }) {
  const now = useNow(50);
  const remaining = state.paused ? state.leaderboardRemainingMs : state.leaderboardDeadlineAt ? state.leaderboardDeadlineAt - now : 0;
  // Hold the previous standings for 900 ms after the wipe, then divide the rest equally between pages.
  const movementDuration = state.leaderboardDurationMs - PHASE_WIPE_MS - 900;
  const movementElapsed = movementDuration - (remaining ?? state.leaderboardDurationMs);
  const showCurrent = final || movementElapsed >= 0;
  const progress = Math.max(0, Math.min(100, ((remaining ?? 0) / state.leaderboardDurationMs) * 100));
  const finalRound = state.roundIndex + 1 >= state.totalRounds;
  const players = showCurrent ? state.players : [...state.players].sort((a, b) => a.previousRank - b.previousRank || a.name.localeCompare(b.name));
  const winners = new Set(state.result?.winners.map((player) => player.id) ?? []);
  const topCount = final ? Math.min(2, players.length) : players.length < 6 ? 1 : Math.min(3, players.length);
  const bottomCount = players.length < 7 ? 1 : 3;
  const heading = final ? 'FULL TIME' : showCurrent ? `ROUND ${state.roundIndex + 1} COMPLETE` : state.roundIndex ? `AFTER ROUND ${state.roundIndex}` : 'KICKOFF STANDINGS';
  return <div className={`leaderboard-screen ${final ? 'leaderboard-final' : 'leaderboard-live'}`} style={{ '--table-rows': players.length + 1 } as CSSProperties}><div className="league-header"><div><span>{heading}</span><h2>{final ? 'FINAL LEAGUE TABLE' : 'THE TABLE'}</h2></div>{!final && <div className="next-round">{finalRound ? <>UP NEXT<br /><b>AWARDS</b></> : <>NEXT ROUND<br /><b>{state.roundIndex + 2} / {state.totalRounds}</b></>}</div>}</div><div className="league-table" data-standings={showCurrent ? 'current' : 'previous'}><div className="league-row league-columns"><span>POS</span><span>MOVE</span><span>PLAYER</span><span>CORRECT</span><span>WRONG / MISSED</span><span>PTS</span></div>{players.map((player, index) => {
    if (final && index < players.length - revealedCount) return <div className="league-row final-row-placeholder" key={`hidden-${player.id}`} aria-hidden="true" />;
    const movement = player.previousRank - player.rank;
    const designation = final ? finalTableDesignation(index, players.length) : null;
    const champion = final && player.rank === 1;
    const promoted = designation === 'promoted';
    const relegated = designation === 'relegated';
    const bottomZone = final ? relegated : index >= players.length - bottomCount && index >= topCount;
    const wasCorrect = winners.has(player.id);
    const previousPoints = wasCorrect ? (state.currentClip?.isBonus ? GAME_CONFIG.bonusPointMultiplier : 1) : 0;
    const correct = showCurrent ? player.correct : Math.max(0, player.correct - Number(wasCorrect));
    const wrong = showCurrent ? player.incorrect + player.missed : Math.max(0, player.incorrect + player.missed - Number(!wasCorrect));
    const score = showCurrent ? player.score : Math.max(0, player.score - previousPoints);
    return <motion.div className={`league-row ${index < topCount ? 'top-zone' : ''} ${bottomZone ? 'bottom-zone' : ''}`} data-player-id={player.id} layout key={player.id} initial={final && !state.finalRevealComplete ? { opacity: 0, y: 14 } : false} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, layout: { type: 'spring', stiffness: 180, damping: 24 } }}><b className="position">{showCurrent ? player.rank : player.previousRank}</b><span className={`movement ${showCurrent && movement > 0 ? 'up' : showCurrent && movement < 0 ? 'down' : ''}`}>{!showCurrent ? '—' : movement > 0 ? `▲ ${movement}` : movement < 0 ? `▼ ${Math.abs(movement)}` : '—'}</span><span className="table-player"><ShirtAvatar avatar={player.avatar} name={player.name} size="sm" /><span className="table-player-name">{player.name}</span>{champion && state.finalRevealComplete && <span className="table-award champion"><Icon name="trophy" size={18} /> CHAMPION</span>}{promoted && <span className="table-award promoted"><span aria-hidden="true">▲</span> PROMOTED</span>}{relegated && <span className="table-award relegated"><span aria-hidden="true">▼</span> RELEGATED</span>}</span><span>{correct}</span><span>{wrong}</span><strong>{score}</strong></motion.div>;
  })}</div>
    {!final && <>
      <TableMovements players={state.players} elapsed={movementElapsed} duration={movementDuration} />
      <div className="leaderboard-timer" role="progressbar" aria-label="Time until next screen" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><div className="leaderboard-timer-label"><span>{state.paused ? 'PAUSED' : finalRound ? 'AWARDS UP NEXT' : 'NEXT CLIP'}</span><span>{Math.ceil(Math.max(0, remaining ?? 0) / 1000)}s</span></div><div className="leaderboard-timer-track"><div style={{ width: `${progress}%` }} /></div></div>
    </>}
  </div>;
}

function AwardSymbol({ kind }: { kind: 'RELEGATED' | 'HOT_STREAK' | 'CLAIRVOYENT' }) {
  if (kind === 'RELEGATED') return <svg viewBox="0 0 120 120" fill="none" aria-hidden="true"><path d="M24 76h72M60 20v48m-20-18 20 20 20-20" stroke="currentColor" strokeWidth="7" strokeLinecap="square" strokeLinejoin="miter" /><path d="M34 92h52" stroke="currentColor" strokeWidth="4" /></svg>;
  if (kind === 'HOT_STREAK') return <svg viewBox="0 0 120 120" fill="none" aria-hidden="true"><path d="M67 12 30 66h26l-5 42 39-58H64l3-38Z" stroke="currentColor" strokeWidth="7" strokeLinejoin="miter" /><path d="M19 31h14M87 85h14" stroke="currentColor" strokeWidth="4" /></svg>;
  return <svg viewBox="0 0 120 120" fill="none" aria-hidden="true"><path d="M11 60s17-29 49-29 49 29 49 29-17 29-49 29S11 60 11 60Z" stroke="currentColor" strokeWidth="6" /><circle cx="60" cy="60" r="14" stroke="currentColor" strokeWidth="6" /><path d="M60 10v10M60 100v10M24 23l7 7M96 23l-7 7" stroke="currentColor" strokeWidth="4" /></svg>;
}

const awardPortraits = {
  RELEGATED: { src: new URL('../data/images/relegated_poch.png', import.meta.url).href, name: 'Mauricio Pochettino' },
  HOT_STREAK: { src: new URL('../data/images/hot_streak_pep.png', import.meta.url).href, name: 'Pep Guardiola' },
  CLAIRVOYENT: { src: new URL('../data/images/clairvoyent_jose.png', import.meta.url).href, name: 'José Mourinho' },
} as const;

function AwardWinners({ award }: { award: AwardView }) {
  if ('soloCalls' in award) {
    return <ol className="solo-calls">
      {award.soloCalls.map((call) => {
        const player = award.recipients.find((recipient) => recipient.id === call.playerId)!;
        return <li key={call.roundNumber}>
          <ShirtAvatar avatar={player.avatar} name={player.name} size="lg" />
          <div>
            <b>{player.name}</b>
            <p><span>Round {call.roundNumber}</span> · {call.shot}</p>
          </div>
        </li>;
      })}
    </ol>;
  }

  return <>
    <div className="award-metric"><strong>{award.metric}</strong><span>{award.detail}</span></div>
    {award.recipients.length ? (
      <div className={`award-recipients ${award.recipients.length === 1 ? 'award-solo' : ''}`}>
        {award.recipients.map((player, index) => (
          <motion.div className="award-recipient" key={player.id} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .25, delay: Math.min(index * .055, .6) }}>
            <ShirtAvatar avatar={player.avatar} name={player.name} size="lg" /><span>{player.name}</span>
          </motion.div>
        ))}
      </div>
    ) : <div className="award-empty">NO QUALIFYING PLAYER THIS MATCH</div>}
  </>;
}

function AwardScreen({ state }: { state: HostGameState }) {
  const now = useNow(50);
  const award = state.award;
  if (!award) return null;
  const remaining = state.paused ? state.awardRemainingMs : state.awardDeadlineAt ? state.awardDeadlineAt - now : 0;
  const titles = { RELEGATED: 'RELEGATED', HOT_STREAK: 'HOT STREAK', CLAIRVOYENT: 'CLAIRVOYENT' };
  const descriptions = { RELEGATED: 'SENT DOWN TO THE CHAMPIONSHIP.', HOT_STREAK: 'ONE CALL AFTER ANOTHER.', CLAIRVOYENT: 'THE SPECIAL ONE.' };
  const ordinal = { RELEGATED: '01', HOT_STREAK: '02', CLAIRVOYENT: '03' };
  const portrait = awardPortraits[award.kind];
  return <div className={`award-screen award-${award.kind.toLowerCase().replace('_', '-')}`}>
    <div className="award-screen-texture" aria-hidden="true" />
    <div className="award-topbar"><span>GOAL GUESSR <b>/</b> THE AWARDS</span><span>{ordinal[award.kind]} <b>/</b> 03</span></div>
    <div className="award-main"><motion.div className="award-portrait" initial={{ opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: .4 }}><div className="award-portrait-image"><img src={portrait.src} alt={portrait.name} /></div><div className="award-portrait-caption"><span className="award-portrait-icon"><AwardSymbol kind={award.kind} /></span><span>END OF MATCH HONOURS<b>{portrait.name}</b></span><strong>{ordinal[award.kind]}</strong></div></motion.div>
      <div className="award-content">
        <div className="award-eyebrow">THE END OF MATCH AWARDS <span>/</span> {ordinal[award.kind]}</div>
        <motion.h1 initial={{ x: 28, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ duration: .3 }}>{titles[award.kind]}</motion.h1>
        <p className="award-description">{'soloCalls' in award ? 'ONLY ONE PLAYER GOT EACH OF THESE SHOTS RIGHT.' : descriptions[award.kind]}</p>
        <AwardWinners award={award} />
      </div></div>
    <CountdownBall durationMs={state.voteDurationMs} deadlineAt={state.awardDeadlineAt} remainingMs={state.awardRemainingMs} />
    <div className="award-footer">
      <span>{state.paused ? 'PAUSED' : award.kind === 'CLAIRVOYENT' ? 'FINAL TABLE UP NEXT' : 'NEXT AWARD'}</span>
      <span>{Math.ceil(Math.max(0, remaining ?? 0) / 1000)}s</span>
    </div>
  </div>;
}

function ChampionTrophy() {
  return <svg className="champion-trophy" viewBox="0 0 120 120" aria-hidden="true">
    <defs>
      <linearGradient id="trophy-gold">
        <stop stopColor="#b96b07" /><stop offset=".16" stopColor="#ffcf40" />
        <stop offset=".32" stopColor="#fff5ac" /><stop offset=".52" stopColor="#ffdf5c" />
        <stop offset=".84" stopColor="#e4920b" /><stop offset="1" stopColor="#ffdb57" />
      </linearGradient>
    </defs>
    <g fill="url(#trophy-gold)" stroke="#ffdf69" strokeWidth="1.5">
      <g className="trophy-handles" fill="none" strokeWidth="7">
        <path d="M35 21H10Q11 56 44 59M85 21H110Q109 56 76 59" />
      </g>
      <path d="M54 67H66Q63 92 79 93V99H41V93Q57 92 54 67Z" />
      <path d="M29 12H91C90 52 80 73 60 73S30 52 29 12Z" />
      <rect x="25" y="7" width="70" height="9" rx="4" />
      <rect x="34" y="98" width="52" height="14" rx="3" />
    </g>
    <path className="trophy-star" fill="#aa5808" d="M60 23L65 34L77 36L68 45L70 57L60 51L50 57L52 45L43 36L55 34Z" />
    <path d="M47 105H73" stroke="#9b540f" strokeWidth="4" />
  </svg>;
}

function FinalResults({ state, onPlayAgain, onLobby }: { state: HostGameState; onPlayAgain: () => void; onLobby: () => void }) {
  const now = useNow(50);
  const winners = state.players.filter((player) => player.rank === 1);
  const elapsed = state.finalRevealStartedAt === null ? 0 : now - state.finalRevealStartedAt;
  const reached = elapsed < GAME_CONFIG.finalRevealLeadMs ? 0 : Math.min(state.players.length, 1 + Math.floor((elapsed - GAME_CONFIG.finalRevealLeadMs) / GAME_CONFIG.finalRevealRowMs));
  const revealedCount = state.finalRevealComplete ? state.players.length : Math.min(reached, Math.max(0, state.players.length - 1));
  return <div className="final-results">
    {state.finalRevealComplete && <><div className="confetti confetti-a" /><div className="confetti confetti-b" /></>}
    <div className="champion-stage">
      {state.finalRevealComplete ? (
        <motion.div className={`winner-presentation ${winners.length > 3 ? 'winner-presentation-many' : winners.length > 1 ? 'winner-presentation-tied' : ''}`}
          initial={{ opacity: 0, y: 20, scale: .96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: .4 }}>
          <div className="champion-emblem">
            <ChampionTrophy />
            <span>CHAMPION{winners.length > 1 ? 'S' : ''}</span>
            {winners.length > 3 && <b>{winners[0].score} / {state.maxPossiblePoints} PTS</b>}
          </div>
          <div className="winner-list">
            {winners.map((winner) => {
              const completed = winner.correct + winner.incorrect + winner.missed;
              return <div key={winner.id}>
                <ShirtAvatar avatar={winner.avatar} name={winner.name} size="lg" />
                <b>{winner.name}</b>
                <strong>{winner.score}<small> / {state.maxPossiblePoints}</small></strong>
                <i>{completed ? Math.round((winner.correct / completed) * 100) : 0}% ACCURACY</i>
              </div>;
            })}
          </div>
        </motion.div>
      ) : (
        <div className="champion-pending"><span>THE FINAL STANDINGS</span><b>THE TABLE IS REVEALING</b><i>THE CHAMPION AWAITS</i></div>
      )}
    </div>
    <Leaderboard state={state} final revealedCount={revealedCount} />
    <div className={`final-actions ${state.finalRevealComplete ? '' : 'final-actions-hidden'}`} aria-hidden={!state.finalRevealComplete}><button className="start-match" disabled={!state.finalRevealComplete} onClick={onPlayAgain}><span>PLAY AGAIN</span><Icon name="play" /></button><button className="outlined-action" disabled={!state.finalRevealComplete} onClick={onLobby}>RETURN TO LOBBY</button></div>
  </div>;
}

type FloatingReaction = { id: number; reaction: Reaction; left: number; drift: number; tilt: number };

function ReactionOverlay({ reactions, onDismiss }: { reactions: FloatingReaction[]; onDismiss: (id: number) => void }) {
  return <div className="reaction-overlay" aria-hidden="true">{reactions.map((item) => <span
    key={item.id}
    className={`floating-reaction floating-${item.reaction}`}
    style={{ left: `${item.left}%`, '--reaction-drift': `${item.drift}px`, '--reaction-tilt': `${item.tilt}deg` } as CSSProperties}
    onAnimationEnd={() => onDismiss(item.id)}
  ><Icon name={item.reaction} size={32} /></span>)}</div>;
}

function HostToolbar({ state, muted, volume, onMute, onVolume, onFullscreen, onPause, onSkip, onPrevious, onSkipBoard, onLobby }: {
  state: HostGameState; muted: boolean; volume: number; onMute: () => void; onVolume: (value: number) => void; onFullscreen: () => void; onPause: () => void; onSkip: () => void; onPrevious: () => void; onSkipBoard: () => void; onLobby: () => void;
}) {
  const active = state.phase !== 'LOBBY' && state.phase !== 'FINAL_RESULTS';
  const awardPhase = state.phase.startsWith('AWARD_');
  const canSkipClip = ['COUNTDOWN', 'VIDEO_PLAYING', 'VOTING', 'VOTE_REVEAL', 'VIDEO_FADE_IN', 'VIDEO_RESUMING'].includes(state.phase);
  return <aside className="host-toolbar">
    <button title={muted ? 'Unmute sound' : 'Mute sound'} onClick={onMute}><Icon name={muted ? 'mute' : 'sound'} /></button>
    <input aria-label="Host volume" type="range" min="0" max="1" step="0.05" value={volume} onChange={(event) => onVolume(Number(event.target.value))} />
    <button title="Fullscreen" onClick={onFullscreen}><Icon name="fullscreen" /></button>
    {active && <button title={state.paused ? 'Resume game' : 'Pause game'} onClick={onPause}><Icon name={state.paused ? 'play' : 'pause'} /></button>}
    {canSkipClip && <button title="Skip this broken clip" onClick={onSkip}><Icon name="skip" /></button>}
    {(awardPhase || state.phase === 'FINAL_RESULTS') && <button className="toolbar-text" disabled={state.paused} onClick={onPrevious}>PREVIOUS</button>}
    {(state.phase === 'LEADERBOARD' || awardPhase) && <button className="toolbar-text" disabled={state.paused} onClick={onSkipBoard}>NEXT</button>}
    {active && <button className="toolbar-exit" onClick={onLobby}>LOBBY</button>}
  </aside>;
}

export function HostApp() {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [state, setState] = useState<HostGameState | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [ownsAudio, setOwnsAudio] = useState(false);
  const [volume, setVolume] = useState(0.55);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const outputMuted = muted || !ownsAudio;
  const audio = useHostAudio(outputMuted ? 0 : volume * EFFECTS_VOLUME);
  const nextReactionId = useRef(0);
  const lastPhase = useRef<GamePhase | null>(null);
  const lastPlayerCount = useRef(0);
  const winnerSoundPlayed = useRef(false);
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
    connection.on('disconnect', () => setOwnsAudio(false));
    connection.on('host:audio-owner', (owner: boolean) => setOwnsAudio(owner));
    connection.on('game:state', (next: HostGameState) => setState(next));
    connection.on('game:reaction', (value: unknown) => {
      if (value !== 'cheer' && value !== 'boo') return;
      const id = ++nextReactionId.current;
      const reaction: FloatingReaction = {
        id,
        reaction: value,
        left: 6 + ((id * .381966 + Math.random() * .05) % 1) * 88,
        drift: (Math.random() - .5) * 50,
        tilt: (Math.random() - .5) * 24,
      };
      setReactions((current) => [...current, reaction]);
    });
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
      if (state.phase === 'BONUS_INTRO') audio.play('reveal');
      if (state.phase.startsWith('AWARD_')) audio.play('reveal');
    }
    if (state.phase === 'FINAL_RESULTS' && state.finalRevealComplete && !winnerSoundPlayed.current) { winnerSoundPlayed.current = true; audio.play('winner'); }
    if (state.phase !== 'FINAL_RESULTS') winnerSoundPlayed.current = false;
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
  if (state.phase === 'LOBBY') screen = <LobbyScreen state={state} audioUnlock={audio.unlock} onRoundCount={(value) => call('host:set-round-count', value)} onBonusCount={(value) => call('host:set-bonus-count', value)} onTiming={(voteSeconds, leaderboardSeconds) => call('host:set-timing', { voteSeconds, leaderboardSeconds })} onStart={() => call('host:start-game')} onRemove={(id) => call('host:remove-player', id)} />;
  else if (state.phase === 'BONUS_INTRO') screen = <BonusIntro state={state} />;
  else if (state.phase === 'COUNTDOWN') screen = <div className="video-phase-overlay"><div className="video-topline">ROUND {state.roundIndex + 1} OF {state.totalRounds}{state.currentClip?.isBonus && <i className="bonus-round-tag">2× BONUS</i>}</div><div className="shooter-card"><span>UP NEXT</span><b>{state.currentClip?.playerName}</b></div><Countdown endsAt={state.countdownEndsAt} /></div>;
  else if (state.phase === 'VIDEO_PLAYING') screen = <div className="video-playing-label"><span>ROUND {state.roundIndex + 1} / {state.totalRounds}{state.currentClip?.isBonus && <i className="bonus-round-tag">2× BONUS</i>}</span><b>{state.currentClip?.playerName}</b></div>;
  else if (state.phase === 'VOTING') screen = <VoteHud state={state} />;
  else if (state.phase === 'VOTE_REVEAL' || state.phase === 'VIDEO_FADE_IN') screen = <VoteRevealTransition state={state} />;
  else if (state.phase === 'VIDEO_RESUMING') screen = <div className="resume-overlay" />;
  else if (state.phase === 'ROUND_RESULT') screen = <RoundResult state={state} />;
  else if (state.phase === 'LEADERBOARD') screen = <Leaderboard state={state} />;
  else if (state.phase === 'GAME_OVER') screen = <GameOver state={state} />;
  else if (state.phase.startsWith('AWARD_')) screen = <AwardScreen state={state} />;
  else screen = <FinalResults state={state} onPlayAgain={() => call('host:play-again')} onLobby={returnLobby} />;

  return <div className={`host-app ${['COUNTDOWN', 'VIDEO_PLAYING', 'VOTING', 'VIDEO_FADE_IN', 'VIDEO_RESUMING'].includes(state.phase) ? 'video-active' : ''}`}>
    {ownsAudio && musicPhases.includes(state.phase) && <HostMusic muted={muted || volume === 0} volume={volume * BACKGROUND_MUSIC_VOLUME} />}
    <HostVideo state={state} socket={socket} muted={outputMuted} volume={volume * CLIP_VOLUME} />
    <PhaseWipe phaseKey={state.phase === 'VIDEO_FADE_IN' ? 'VOTE_REVEAL' : state.phase}>{screen}</PhaseWipe>
    <ReactionOverlay reactions={reactions} onDismiss={(id) => setReactions((current) => current.filter((reaction) => reaction.id !== id))} />
    <HostToolbar state={state} muted={muted} volume={volume} onMute={() => setMuted((current) => !current)} onVolume={setVolume} onFullscreen={fullscreen} onPause={() => call('host:toggle-pause')} onSkip={() => call('host:skip-clip')} onPrevious={() => call('host:previous-award')} onSkipBoard={() => socket?.emit('host:skip-leaderboard')} onLobby={returnLobby} />
    {!ownsAudio && <div className="host-audio-notice">AUDIO IS ACTIVE IN ANOTHER HOST TAB</div>}
    {state.devMode && <div className="dev-controls"><span>DEV</span><button onClick={() => call('host:dev-add-bot')}>+ BOT</button><button onClick={() => socket?.emit('host:dev-advance')}>ADVANCE</button><small>{secondsLeft(state.deadlineAt ?? state.countdownEndsAt, now)}s</small></div>}
    {toast && <motion.div className="host-toast" initial={{ y: -20, opacity: 0 }} animate={{ y: 0, opacity: 1 }}>{toast}</motion.div>}
  </div>;
}
