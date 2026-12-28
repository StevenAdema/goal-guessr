import { motion } from 'motion/react';
import { FormEvent, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { AvatarStyle, Choice, Reaction } from '../shared/config.js';
import type { JoinResponse, PlayerGameState } from '../shared/types.js';
import { getSessionToken, secondsLeft, useNow } from './lib/helpers';
import { FootballGraphic, Icon, Logo, ShirtAvatar } from './ui';

function Connection({ connected }: { connected: boolean }) {
  return <div className={`mobile-connection ${connected ? 'online' : ''}`}><i /><span>{connected ? 'CONNECTED' : 'RECONNECTING'}</span></div>;
}

function WatchTv({ state }: { state: PlayerGameState }) {
  const words = state.phase === 'COUNTDOWN' ? 'GET READY' : state.phase === 'VIDEO_RESUMING' ? 'THE ANSWER IS LIVE' : 'WATCH THE TV';
  return <div className="controller-watch"><div className="watch-pulse"><Icon name="tv" size={64} /></div><span>{words}</span>{state.currentPlayerName && <strong>{state.phase === 'COUNTDOWN' ? state.currentPlayerName : 'KEEP YOUR EYES ON THE REPLAY'}</strong>}{state.isBonusRound && <div className="mobile-bonus-tag">2× BONUS ROUND</div>}<p>{state.phase === 'VIDEO_PLAYING' ? 'THE SHOT IS ON…' : state.phase === 'VIDEO_RESUMING' ? '' : 'YOUR PREDICTION IS COMING UP.'}</p></div>;
}

function BonusIntro({ state }: { state: PlayerGameState }) {
  const now = useNow(50);
  const remaining = state.paused ? state.bonusIntroRemainingMs : state.bonusIntroDeadlineAt ? state.bonusIntroDeadlineAt - now : 0;
  const progress = Math.max(0, Math.min(100, ((remaining ?? 0) / state.voteDurationMs) * 100));
  return <div className="mobile-bonus-intro"><div className="mobile-bonus-badge">2<span>×</span></div><span>BONUS ROUNDS</span><h1>DOUBLE<br />POINTS.</h1><p>THE NEXT <b>{state.bonusRoundCount} {state.bonusRoundCount === 1 ? 'ROUND IS' : 'ROUNDS ARE'}</b><br />WORTH TWO POINTS{state.bonusRoundCount === 1 ? '.' : ' EACH.'}</p><div className="mobile-bonus-progress" role="progressbar" aria-label="Time until bonus rounds" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}><i style={{ width: `${progress}%` }} /></div></div>;
}

function VoteScreen({ state, onVote, voting }: { state: PlayerGameState; onVote: (choice: Choice) => void; voting: boolean }) {
  const now = useNow(50);
  const seconds = secondsLeft(state.deadlineAt, now);
  const progress = state.deadlineAt ? Math.max(0, Math.min(100, ((state.deadlineAt - now) / state.voteDurationMs) * 100)) : 0;
  if (state.voteLocked) return <div className={`locked-screen ${state.voteLocked === 'goal' ? 'locked-goal' : 'locked-miss'}`}><Icon name={state.voteLocked === 'goal' ? 'goal' : 'miss'} size={67} /><span>YOU SAID</span><b>{state.voteLocked === 'goal' ? 'GOAL' : 'NO GOAL'}</b><strong>LOCKED IN</strong><p>WAIT FOR THE REST OF THE ROOM.</p></div>;
  return <div className="controller-vote"><div className="mobile-round"><span>ROUND {state.roundIndex + 1} / {state.totalRounds}{state.isBonusRound && <i className="mobile-bonus-tag">2× BONUS</i>}</span><b>{seconds}s</b></div><h1>WHAT HAPPENS?</h1><p>MAKE YOUR CALL.</p><button className="vote-button vote-goal" disabled={voting} onClick={() => onVote('goal')}><Icon name="goal" size={58} /><span>GOAL</span><small>IT'S IN</small></button><button className="vote-button vote-miss" disabled={voting} onClick={() => onVote('no_goal')}><Icon name="miss" size={58} /><span>NO GOAL</span><small>MISS / DENIED</small></button><div className="mobile-vote-timer"><i style={{ width: `${progress}%` }} /></div></div>;
}

function RoundResult({ state }: { state: PlayerGameState }) {
  const result = state.personalResult;
  const correct = result?.correct;
  return <div className={`mobile-result ${correct ? 'mobile-correct' : 'mobile-wrong'}`}><Icon name={correct ? 'goal' : 'miss'} size={74} /><span>{correct ? 'WHAT A CALL!' : 'NOT THIS TIME'}{state.isBonusRound ? ' / 2× BONUS' : ''}</span><h1>{correct ? 'CORRECT!' : 'WRONG!'}</h1><div className="result-points">{result?.points ?? 0}<small> POINT{result?.points === 1 ? '' : 'S'}</small></div><p>THE ANSWER WAS <b>{result?.outcome === 'goal' ? 'GOAL' : 'NO GOAL'}</b></p></div>;
}

function PersonalScore({ state, final = false }: { state: PlayerGameState; final?: boolean }) {
  const player = state.player;
  if (!player) return null;
  const completedRounds = player.correct + player.incorrect + player.missed;
  return <div className={`personal-score ${final ? 'personal-final' : ''}`}><ShirtAvatar avatar={player.avatar} name={player.name} size="lg" /><div><span>{final ? 'FINAL POSITION' : 'YOUR POSITION'}</span><b>{player.rank}{player.rank === 1 ? 'ST' : player.rank === 2 ? 'ND' : player.rank === 3 ? 'RD' : 'TH'}</b></div><div><span>POINTS</span><b>{player.score}<small> / {state.maxPossiblePoints}</small></b></div><div><span>ACCURACY</span><b>{completedRounds ? Math.round((player.correct / completedRounds) * 100) : 0}%</b></div>{final && <p>{player.rank === 1 ? 'YOU ARE TOP OF THE TABLE!' : 'THANKS FOR PLAYING.'}</p>}</div>;
}

function WaitingRoom({ state, onJersey }: { state: PlayerGameState; onJersey: (jersey: AvatarStyle) => void }) {
  const player = state.player;
  const avatar = player?.avatar;
  return <div className="controller-waiting"><div className="waiting-status"><span><i /> PLAYER CONFIRMED</span><b>READY</b></div><div className="waiting-content"><FootballGraphic className="waiting-football" /><span className="waiting-kicker">WELCOME TO THE SQUAD</span><h1>YOU'RE IN.</h1>{player && avatar && <><div className="waiting-player"><ShirtAvatar avatar={avatar} name={player.name} size="lg" /><div><span>PLAYER</span><b>{player.name}</b></div></div><div className="jersey-picker"><div className="jersey-heading">CUSTOMISE YOUR SHIRT</div><div className="jersey-patterns"><button type="button" className={avatar.pattern === 'solid' ? 'selected' : ''} aria-pressed={avatar.pattern === 'solid'} onClick={() => onJersey({ ...avatar, pattern: 'solid' })}>SOLID</button><button type="button" className={avatar.pattern === 'stripe' ? 'selected' : ''} aria-pressed={avatar.pattern === 'stripe'} onClick={() => onJersey({ ...avatar, pattern: 'stripe', stripe: avatar.stripe === avatar.base ? '#f2f5fa' : avatar.stripe })}>STRIPES</button></div><div className="jersey-colors"><label>SHIRT COLOR <input type="color" value={avatar.base} onChange={(event) => onJersey({ ...avatar, base: event.target.value })} /></label>{avatar.pattern === 'stripe' && <label>STRIPE COLOR <input type="color" value={avatar.stripe} onChange={(event) => onJersey({ ...avatar, stripe: event.target.value })} /></label>}</div></div></>}<p>THE HOST WILL START THE MATCH ON THE TV.</p></div><div className="waiting-footer">STAND BY FOR KICKOFF <span> / </span> GOAL GUESSR</div></div>;
}

function ControllerHome({ onJoin, error, joining }: { onJoin: (name: string) => void; error: string | null; joining: boolean }) {
  const [name, setName] = useState('');
  const submit = (event: FormEvent) => { event.preventDefault(); onJoin(name); };
  return <div className="controller-home">
    <div className="phone-spotlight" aria-hidden="true" />
    <div className="mobile-menu-header"><i /> PLAYER SETUP</div>
    <div className="controller-brand"><FootballGraphic className="phone-football" /><p className="controller-eyebrow">THE FOOTBALL PREDICTION GAME</p><Logo /><p className="controller-intro">ONE SHOT. <strong>YOUR CALL.</strong></p></div>
    <div className="controller-join-panel"><div className="controller-panel-heading"><span>JOIN THE MATCH</span><b>01 / 01</b></div><form onSubmit={submit}><label htmlFor="player-name">PICK YOUR PLAYER NAME</label><input id="player-name" autoFocus autoComplete="nickname" value={name} maxLength={16} onChange={(event) => setName(event.target.value)} placeholder="YOUR NAME" /><button disabled={joining || !name.trim()}>{joining ? 'JOINING…' : 'JOIN THE SQUAD'} <Icon name="play" size={21} /></button></form>{error && <div className="join-error">{error}</div>}</div>
    <div className="controller-help"><Icon name="wifi" size={17} /> STAY ON THE SAME WI-FI AS THE TV</div>
  </div>;
}

function ReactingStage({ children, onReact, connected }: { children: ReactNode; onReact: (reaction: Reaction) => void; connected: boolean }) {
  return <div className="controller-reaction-layout">
    <div className="controller-reaction-content">{children}</div>
    <div className="reaction-controls">
      <div className="reaction-heading"><span /> REACT ON THE TV <span /></div>
      <div className="reaction-buttons">
        <button type="button" className="reaction-button reaction-cheer" disabled={!connected} onClick={() => onReact('cheer')}><Icon name="cheer" size={28} /><span>CHEER</span></button>
        <button type="button" className="reaction-button reaction-boo" disabled={!connected} onClick={() => onReact('boo')}><Icon name="boo" size={28} /><span>BOO</span></button>
      </div>
    </div>
  </div>;
}

function ControllerStage({ state, onVote, onJersey, onReact, voting, connected }: { state: PlayerGameState; onVote: (choice: Choice) => void; onJersey: (jersey: AvatarStyle) => void; onReact: (reaction: Reaction) => void; voting: boolean; connected: boolean }) {
  if (state.paused) return <div className="controller-paused"><Icon name="pause" size={52} /><h1>GAME PAUSED</h1><p>HOLD TIGHT. THE HOST WILL RESUME THE MATCH.</p></div>;
  if (state.phase === 'LOBBY') return <WaitingRoom state={state} onJersey={onJersey} />;
  if (state.phase === 'BONUS_INTRO') return <BonusIntro state={state} />;
  if (state.phase === 'COUNTDOWN' || state.phase === 'VIDEO_PLAYING') return <WatchTv state={state} />;
  if (state.phase === 'VIDEO_RESUMING') return <ReactingStage onReact={onReact} connected={connected}><WatchTv state={state} /></ReactingStage>;
  if (state.phase === 'VOTING') return <VoteScreen state={state} onVote={onVote} voting={voting} />;
  if (state.phase === 'VOTE_REVEAL') return <div className="votes-in"><div className="vote-lock-shape"><Icon name="users" size={60} /></div><h1>VOTES ARE IN.</h1><p>SEE HOW THE ROOM SPLIT ON THE TV.</p></div>;
  if (state.phase === 'ROUND_RESULT') return <ReactingStage onReact={onReact} connected={connected}><RoundResult state={state} /></ReactingStage>;
  if (state.phase === 'LEADERBOARD') return <ReactingStage onReact={onReact} connected={connected}><div className="mobile-table"><span>ROUND {state.roundIndex + 1} COMPLETE</span><h1>CHECK THE TABLE</h1><PersonalScore state={state} /><p>{state.roundIndex + 1 >= state.totalRounds ? 'THE AWARDS ARE COMING UP.' : 'THE NEXT REPLAY IS COMING UP.'}</p></div></ReactingStage>;
  if (state.phase.startsWith('AWARD_') || (state.phase === 'FINAL_RESULTS' && !state.finalRevealComplete)) return <div className="controller-watch"><div className="watch-pulse"><Icon name="tv" size={64} /></div><span>WATCH THE TV</span><strong>{state.phase === 'FINAL_RESULTS' ? 'THE FINAL TABLE IS REVEALING' : 'IT’S AWARDS TIME'}</strong><p>THE RESULTS ARE COMING IN.</p></div>;
  return <div className="mobile-final"><Icon name="trophy" size={69} /><h1>FULL TIME</h1><PersonalScore state={state} final /></div>;
}

export function PlayerApp() {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [state, setState] = useState<PlayerGameState | null>(null);
  const [joined, setJoined] = useState(false);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voting, setVoting] = useState(false);
  const [connected, setConnected] = useState(false);
  const savedName = useRef<string | null>(window.localStorage.getItem('goal-panic-username'));
  const token = useRef(getSessionToken());

  const join = useCallback((connection: Socket, username: string) => {
    setJoining(true);
    connection.emit('player:join', { token: token.current, username }, (result: JoinResponse) => {
      setJoining(false);
      if (!result?.ok) {
        setJoined(false);
        setError(result?.error ?? 'Could not join the squad.');
        return;
      }
      savedName.current = username.trim().replace(/\s+/g, ' ');
      window.localStorage.setItem('goal-panic-username', savedName.current);
      setError(null);
      setJoined(true);
    });
  }, []);

  useEffect(() => {
    const connection = io({ reconnection: true, reconnectionDelay: 400, reconnectionDelayMax: 2500, timeout: 8000 });
    setSocket(connection);
    connection.on('connect', () => {
      setConnected(true);
      if (savedName.current) join(connection, savedName.current);
    });
    connection.on('disconnect', () => setConnected(false));
    connection.on('game:state', (next: PlayerGameState) => {
      setState(next);
      if (next.player) setJoined(true);
      if (next.phase !== 'VOTING') setVoting(false);
    });
    return () => { connection.disconnect(); };
  }, [join]);

  useEffect(() => {
    if (!joined || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const request = async () => { try { lock = await navigator.wakeLock.request('screen'); } catch { /* unavailable on non-secure LAN origins */ } };
    void request();
    const onVisible = () => { if (document.visibilityState === 'visible') void request(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); void lock?.release(); };
  }, [joined]);

  const castVote = (choice: Choice) => {
    if (!socket || voting) return;
    setVoting(true);
    navigator.vibrate?.(22);
    socket.emit('player:vote', choice, (result: { ok: boolean; error?: string }) => {
      if (!result.ok) { setVoting(false); setError(result.error ?? 'Your vote did not go through.'); }
    });
  };

  const changeJersey = (jersey: AvatarStyle) => {
    socket?.emit('player:jersey', jersey, (result: { ok: boolean; error?: string }) => {
      if (!result.ok) setError(result.error ?? 'Could not update your shirt.');
    });
  };

  const sendReaction = (reaction: Reaction) => {
    if (socket && connected) socket.emit('player:reaction', reaction);
  };

  if (!joined) return <main className="controller-app"><Connection connected={connected} /><ControllerHome joining={joining} error={error} onJoin={(name) => socket && join(socket, name)} /></main>;
  if (!state) return <main className="controller-app"><Connection connected={connected} /><div className="controller-loading"><Logo compact /><span className="spinner" />SYNCING MATCH…</div></main>;
  return <main className="controller-app"><header className="controller-header"><Logo compact /><div className="mobile-score"><span>{state.player?.name}</span><b>{state.player?.score ?? 0} PTS</b></div><Connection connected={connected} /></header><motion.div className="controller-stage" key={`${state.phase}-${state.roundIndex}`} initial={{ opacity: 0, y: 9 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}><ControllerStage state={state} onVote={castVote} onJersey={changeJersey} onReact={sendReaction} voting={voting} connected={connected} /></motion.div>{error && <button className="controller-error" onClick={() => setError(null)}>{error} ×</button>}</main>;
}
