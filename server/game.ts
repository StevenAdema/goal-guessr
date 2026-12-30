import { randomUUID } from 'node:crypto';
import { AVATARS, GAME_CONFIG, REACTION_PHASES, type AvatarStyle, type Choice, type GamePhase } from '../shared/config.js';
import type { Clip } from './clips.js';
import type { ClipView, HostGameState, JoinResponse, PlayerGameState, PublicPlayer, VoteRevealPlayer } from '../shared/types.js';
import { calculateAwards, type RoundHistory } from './awards.js';
import { selectBalancedClips } from './clip-selection.js';

type TimerAction = 'countdown-end' | 'voting-end' | 'vote-reveal-end' | 'video-fade-end' | 'result-end' | 'leaderboard-end' | 'bonus-intro-end' | 'game-over-end' | 'award-end' | 'final-reveal-complete';
const awardPhases: GamePhase[] = ['AWARD_RELEGATED', 'AWARD_HOT_STREAK', 'AWARD_CLAIRVOYENT'];

type PlayerRecord = {
  id: string;
  sessionToken: string;
  normalizedName: string;
  name: string;
  avatar: AvatarStyle;
  connected: boolean;
  score: number;
  correct: number;
  incorrect: number;
  missed: number;
  rank: number;
  previousRank: number;
  vote: Choice | null;
  simulated: boolean;
  lastRoundResult: { correct: boolean; voted: boolean; points: number; outcome: Choice } | null;
};

type ScheduledTimer = {
  action: TimerAction;
  at: number;
  handle: NodeJS.Timeout;
};

const validSessionToken = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 16 && value.length <= 128;

const normalizedUsername = (value: unknown): { name: string; normalized: string } | null => {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 16) return null;
  return { name, normalized: name.toLocaleLowerCase() };
};

export class GameEngine {
  private readonly clips: Clip[];
  private readonly onChange: () => void;
  private players = new Map<string, PlayerRecord>();
  private sessionToPlayer = new Map<string, string>();
  private phase: GamePhase = 'LOBBY';
  private paused = false;
  private selectedRoundCount: number | 'all' = 'all';
  private selectedBonusCount = 0;
  private bonusIntroShown = false;
  private rounds: Clip[] = [];
  private roundIndex = 0;
  private currentClip: Clip | null = null;
  private deadlineAt: number | null = null;
  private countdownEndsAt: number | null = null;
  private scheduled: ScheduledTimer | null = null;
  private pausedAction: { action: TimerAction; remaining: number } | null = null;
  private botTimers = new Set<NodeJS.Timeout>();
  private message: string | null = null;
  private roundScored = false;
  private voteDurationMs: number = GAME_CONFIG.voteDurationMs;
  private leaderboardDurationMs: number = GAME_CONFIG.leaderboardDurationMs;
  private history: RoundHistory[] = [];
  private finalRevealStartedAt: number | null = null;
  private finalRevealComplete = false;

  setTiming(value: unknown): { ok: boolean; error?: string } {
    if (this.phase !== 'LOBBY' || !value || typeof value !== 'object') return { ok: false, error: 'Settings can only be changed in the lobby.' };
    const settings = value as Record<string, unknown>;
    if (![5, 10, 15, 20, 30].includes(Number(settings.voteSeconds)) || ![3, 5, 7, 10, 15].includes(Number(settings.leaderboardSeconds))) return { ok: false, error: 'Invalid timing.' };
    this.voteDurationMs = Number(settings.voteSeconds) * 1000;
    this.leaderboardDurationMs = Number(settings.leaderboardSeconds) * 1000;
    this.onChange();
    return { ok: true };
  }

  constructor(clips: Clip[], onChange: () => void, private readonly devMode = false) {
    this.clips = clips;
    this.onChange = onChange;
  }

  getPhase(): GamePhase {
    return this.phase;
  }

  canReact(playerId: string): boolean {
    return !this.paused && REACTION_PHASES.includes(this.phase) && Boolean(this.players.get(playerId)?.connected);
  }

  setJersey(playerId: string, value: unknown): { ok: boolean; error?: string } {
    if (this.phase !== 'LOBBY') return { ok: false, error: 'Jerseys are locked once the match starts.' };
    const player = this.players.get(playerId);
    if (!player || !value || typeof value !== 'object') return { ok: false, error: 'Invalid jersey.' };
    const jersey = value as Record<string, unknown>;
    const color = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
    if ((jersey.pattern !== 'solid' && jersey.pattern !== 'stripe') || !color(jersey.base) || !color(jersey.stripe)) return { ok: false, error: 'Choose valid jersey colors.' };
    player.avatar = { pattern: jersey.pattern, base: jersey.base, stripe: jersey.pattern === 'solid' ? jersey.base : jersey.stripe, trim: jersey.base };
    this.onChange();
    return { ok: true };
  }

  getClipById(id: string): Clip | undefined {
    return this.clips.find((clip) => clip.id === id);
  }

  joinPlayer(sessionToken: unknown, username: unknown): JoinResponse {
    if (!validSessionToken(sessionToken)) return { ok: false, error: 'That controller session is not valid. Refresh and try again.' };
    const existingId = this.sessionToPlayer.get(sessionToken);
    const existing = existingId ? this.players.get(existingId) : undefined;
    if (existing) {
      existing.connected = true;
      this.onChange();
      return { ok: true, player: this.publicPlayer(existing) };
    }

    if (this.phase !== 'LOBBY') return { ok: false, error: 'The game has already started. Join the next lobby.' };
    if (this.players.size >= GAME_CONFIG.maxPlayers) return { ok: false, error: 'This game is full (15 players).' };
    const validName = normalizedUsername(username);
    if (!validName) return { ok: false, error: 'Use a name between 1 and 16 characters.' };
    if ([...this.players.values()].some((player) => player.normalizedName === validName.normalized)) {
      return { ok: false, error: 'That name is already on the squad.' };
    }

    const player: PlayerRecord = {
      id: randomUUID(),
      sessionToken,
      normalizedName: validName.normalized,
      name: validName.name,
      avatar: { ...AVATARS[this.players.size % AVATARS.length], pattern: 'solid' },
      connected: true,
      score: 0,
      correct: 0,
      incorrect: 0,
      missed: 0,
      rank: 1,
      previousRank: 1,
      vote: null,
      simulated: false,
      lastRoundResult: null,
    };
    this.players.set(player.id, player);
    this.sessionToPlayer.set(sessionToken, player.id);
    this.recalculateRanks();
    this.onChange();
    return { ok: true, player: this.publicPlayer(player) };
  }

  reconnect(sessionToken: unknown): PlayerRecord | null {
    if (!validSessionToken(sessionToken)) return null;
    const playerId = this.sessionToPlayer.get(sessionToken);
    const player = playerId ? this.players.get(playerId) : undefined;
    if (!player) return null;
    player.connected = true;
    this.onChange();
    return player;
  }

  disconnectPlayer(playerId: string): void {
    const player = this.players.get(playerId);
    if (!player) return;
    player.connected = false;
    if (this.phase === 'VOTING') this.closeVotingIfComplete();
    this.onChange();
  }

  removePlayer(playerId: string): { ok: boolean; error?: string } {
    if (this.phase !== 'LOBBY') return { ok: false, error: 'Players can only be removed from the lobby.' };
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: 'Player not found.' };
    this.players.delete(playerId);
    this.sessionToPlayer.delete(player.sessionToken);
    this.recalculateRanks();
    this.onChange();
    return { ok: true };
  }

  setRoundCount(value: unknown): { ok: boolean; error?: string } {
    if (this.phase !== 'LOBBY') return { ok: false, error: 'Round settings are locked once play begins.' };
    if (value === 'all') {
      this.selectedRoundCount = 'all';
    } else if (typeof value === 'number' && GAME_CONFIG.roundOptions.includes(value as (typeof GAME_CONFIG.roundOptions)[number]) && value <= this.regularClipCount()) {
      this.selectedRoundCount = value;
    } else {
      return { ok: false, error: 'That round count is unavailable.' };
    }
    this.onChange();
    return { ok: true };
  }

  setBonusCount(value: unknown): { ok: boolean; error?: string } {
    if (this.phase !== 'LOBBY') return { ok: false, error: 'Round settings are locked once play begins.' };
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > GAME_CONFIG.maxBonusClips || value > this.bonusClipCount()) return { ok: false, error: 'That bonus clip count is unavailable.' };
    this.selectedBonusCount = value;
    this.onChange();
    return { ok: true };
  }

  startGame(): { ok: boolean; error?: string } {
    if (this.phase !== 'LOBBY') return { ok: false, error: 'A game is already underway.' };
    if (!this.regularClipCount() && !this.selectedBonusCount) return { ok: false, error: 'Add regular clips or select available bonus clips before starting.' };
    if (![...this.players.values()].some((player) => player.connected)) return { ok: false, error: 'At least one connected player is needed.' };

    const requested = this.selectedRoundCount === 'all' ? this.regularClipCount() : this.selectedRoundCount;
    this.rounds = selectBalancedClips(this.clips, requested, this.selectedBonusCount);
    this.roundIndex = 0;
    this.bonusIntroShown = false;
    this.history = [];
    this.finalRevealStartedAt = null;
    this.finalRevealComplete = false;
    for (const player of this.players.values()) this.resetPlayerScore(player);
    this.recalculateRanks();
    this.message = null;
    this.beginNextRoundOrIntro();
    return { ok: true };
  }

  hostVideoReady(clipId: unknown): { ok: boolean } {
    if (this.paused || this.phase !== 'COUNTDOWN' || !this.currentClip || clipId !== this.currentClip.id || this.countdownEndsAt) return { ok: false };
    this.countdownEndsAt = Date.now() + GAME_CONFIG.countdownDurationMs;
    this.schedule('countdown-end', GAME_CONFIG.countdownDurationMs);
    this.onChange();
    return { ok: true };
  }

  hostVideoPaused(clipId: unknown): { ok: boolean } {
    if (this.paused || this.phase !== 'VIDEO_PLAYING' || !this.currentClip || clipId !== this.currentClip.id) return { ok: false };
    this.beginVoting();
    return { ok: true };
  }

  hostVideoEnded(clipId: unknown): { ok: boolean } {
    if (this.paused || this.phase !== 'VIDEO_RESUMING' || !this.currentClip || clipId !== this.currentClip.id) return { ok: false };
    this.scoreRound();
    this.phase = 'ROUND_RESULT';
    this.deadlineAt = null;
    this.schedule('result-end', GAME_CONFIG.resultDurationMs);
    this.onChange();
    return { ok: true };
  }

  hostVideoError(clipId: unknown): { ok: boolean } {
    if (!this.currentClip || clipId !== this.currentClip.id || !['COUNTDOWN', 'VIDEO_PLAYING', 'VOTING', 'VOTE_REVEAL', 'VIDEO_FADE_IN', 'VIDEO_RESUMING'].includes(this.phase)) return { ok: false };
    this.skipCurrentClip('A clip could not be played and was skipped.');
    return { ok: true };
  }

  castVote(playerId: string, value: unknown): { ok: boolean; error?: string } {
    if (this.paused || this.phase !== 'VOTING') return { ok: false, error: 'Voting is not open.' };
    if (this.deadlineAt !== null && Date.now() >= this.deadlineAt) {
      this.finishVoting();
      return { ok: false, error: 'Voting has closed.' };
    }
    const player = this.players.get(playerId);
    if (!player || !player.connected) return { ok: false, error: 'Your controller is disconnected.' };
    if (value !== 'goal' && value !== 'no_goal') return { ok: false, error: 'Invalid prediction.' };
    if (player.vote) return { ok: false, error: 'Your prediction is already locked.' };
    player.vote = value;
    this.closeVotingIfComplete();
    this.onChange();
    return { ok: true };
  }

  togglePause(): { ok: boolean; paused: boolean } {
    if (this.phase === 'LOBBY' || this.phase === 'FINAL_RESULTS') return { ok: false, paused: this.paused };
    if (!this.paused) {
      this.paused = true;
      this.clearBotTimers();
      if (this.scheduled) {
        this.pausedAction = {
          action: this.scheduled.action,
          remaining: Math.max(0, this.scheduled.at - Date.now()),
        };
        clearTimeout(this.scheduled.handle);
        this.scheduled = null;
      }
    } else {
      this.paused = false;
      if (this.pausedAction) {
        const { action, remaining } = this.pausedAction;
        this.pausedAction = null;
        if (this.phase === 'VOTING') this.deadlineAt = Date.now() + remaining;
        if (this.phase === 'COUNTDOWN') this.countdownEndsAt = Date.now() + remaining;
        this.schedule(action, remaining);
        if (this.phase === 'VOTING') this.queueBotVotes(remaining);
      }
    }
    this.onChange();
    return { ok: true, paused: this.paused };
  }

  skipCurrentClip(message = 'Host skipped this clip.'): { ok: boolean; error?: string } {
    if (!['COUNTDOWN', 'VIDEO_PLAYING', 'VOTING', 'VOTE_REVEAL', 'VIDEO_FADE_IN', 'VIDEO_RESUMING'].includes(this.phase) || !this.currentClip) return { ok: false, error: 'There is no active clip to skip.' };
    this.clearScheduled();
    this.clearBotTimers();
    this.paused = false;
    this.pausedAction = null;
    this.message = message;
    this.rounds.splice(this.roundIndex, 1);
    if (!this.rounds.length || this.roundIndex >= this.rounds.length) {
      this.currentClip = null;
      this.deadlineAt = null;
      this.countdownEndsAt = null;
      this.beginAwards();
      return { ok: true };
    }
    this.beginNextRoundOrIntro();
    return { ok: true };
  }

  skipLeaderboard(): { ok: boolean } {
    if ((this.phase !== 'LEADERBOARD' && !awardPhases.includes(this.phase)) || this.paused) return { ok: false };
    this.clearScheduled();
    if (this.phase === 'LEADERBOARD') this.advanceAfterLeaderboard();
    else this.advanceAward();
    return { ok: true };
  }

  previousAward(): { ok: boolean } {
    const index = this.phase === 'FINAL_RESULTS' ? awardPhases.length : awardPhases.indexOf(this.phase);
    if (this.paused || index < 0) return { ok: false };
    if (index === 0) this.beginAwards();
    else this.showAward(index - 1);
    return { ok: true };
  }

  playAgain(): { ok: boolean; error?: string } {
    if (this.phase !== 'FINAL_RESULTS') return { ok: false, error: 'Finish the current game first.' };
    if (!this.finalRevealComplete) return { ok: false, error: 'Wait for the final table to finish revealing.' };
    this.history = [];
    this.finalRevealStartedAt = null;
    this.finalRevealComplete = false;
    for (const player of this.players.values()) this.resetPlayerScore(player);
    this.recalculateRanks();
    this.message = null;
    const requested = this.selectedRoundCount === 'all' ? this.regularClipCount() : Math.min(this.selectedRoundCount, this.regularClipCount());
    this.rounds = selectBalancedClips(this.clips, requested, this.selectedBonusCount);
    if (!this.rounds.length) return { ok: false, error: 'There are no clips available.' };
    this.roundIndex = 0;
    this.bonusIntroShown = false;
    this.beginNextRoundOrIntro();
    return { ok: true };
  }

  returnToLobby(): void {
    this.clearScheduled();
    this.clearBotTimers();
    this.phase = 'LOBBY';
    this.paused = false;
    this.pausedAction = null;
    this.rounds = [];
    this.roundIndex = 0;
    this.currentClip = null;
    this.deadlineAt = null;
    this.countdownEndsAt = null;
    this.message = null;
    this.history = [];
    this.finalRevealStartedAt = null;
    this.finalRevealComplete = false;
    this.bonusIntroShown = false;
    for (const player of this.players.values()) this.resetPlayerScore(player);
    this.recalculateRanks();
    this.onChange();
  }

  addSimulatedPlayer(): { ok: boolean; error?: string } {
    if (!this.devMode) return { ok: false, error: 'Development tools are disabled.' };
    if (this.phase !== 'LOBBY') return { ok: false, error: 'Add simulated players from the lobby.' };
    if (this.players.size >= GAME_CONFIG.maxPlayers) return { ok: false, error: 'The squad is full.' };
    const ordinal = [...this.players.values()].filter((player) => player.simulated).length + 1;
    const name = `Test Striker ${ordinal}`;
    const player: PlayerRecord = {
      id: randomUUID(),
      sessionToken: `sim-${randomUUID()}`,
      normalizedName: name.toLowerCase(),
      name,
      avatar: { ...AVATARS[this.players.size % AVATARS.length], pattern: 'solid' },
      connected: true,
      score: 0,
      correct: 0,
      incorrect: 0,
      missed: 0,
      rank: 1,
      previousRank: 1,
      vote: null,
      simulated: true,
      lastRoundResult: null,
    };
    this.players.set(player.id, player);
    this.sessionToPlayer.set(player.sessionToken, player.id);
    this.recalculateRanks();
    this.onChange();
    return { ok: true };
  }

  devAdvance(): { ok: boolean } {
    if (!this.devMode || this.paused) return { ok: false };
    this.clearScheduled();
    switch (this.phase) {
      case 'LOBBY':
        this.startGame();
        break;
      case 'COUNTDOWN':
        this.countdownEndsAt = null;
        this.phase = 'VIDEO_PLAYING';
        this.onChange();
        break;
      case 'BONUS_INTRO':
        this.beginRound();
        break;
      case 'VIDEO_PLAYING':
        this.beginVoting();
        break;
      case 'VOTING':
        this.finishVoting();
        break;
      case 'VOTE_REVEAL':
        this.beginVideoFade();
        break;
      case 'VIDEO_FADE_IN':
        this.phase = 'VIDEO_RESUMING';
        this.onChange();
        break;
      case 'VIDEO_RESUMING':
        this.hostVideoEnded(this.currentClip?.id);
        break;
      case 'ROUND_RESULT':
        this.advanceAfterResult();
        break;
      case 'LEADERBOARD':
        this.advanceAfterLeaderboard();
        break;
      case 'GAME_OVER':
        this.showAward(0);
        break;
      case 'AWARD_RELEGATED':
      case 'AWARD_HOT_STREAK':
      case 'AWARD_CLAIRVOYENT':
        this.advanceAward();
        break;
      case 'FINAL_RESULTS':
        break;
    }
    return { ok: true };
  }

  hostState(joinUrl: string): HostGameState {
    const resultVisible = this.phase === 'ROUND_RESULT' || this.phase === 'LEADERBOARD' || this.phase === 'FINAL_RESULTS';
    const revealVisible = this.phase === 'VOTE_REVEAL' || this.phase === 'VIDEO_FADE_IN';
    const eligibleVoters = [...this.players.values()].filter((player) => player.connected);
    const pendingVoters = eligibleVoters.filter((player) => !player.vote);
    const awardIndex = awardPhases.indexOf(this.phase);
    return {
      phase: this.phase,
      paused: this.paused,
      availableClips: this.regularClipCount(),
      availableBonusClips: this.bonusClipCount(),
      players: this.rankedPlayers().map((player) => this.publicPlayer(player)),
      roundIndex: this.roundIndex,
      totalRounds: this.rounds.length,
      selectedRoundCount: this.selectedRoundCount,
      selectedBonusCount: this.selectedBonusCount,
      bonusRoundCount: this.rounds.filter((clip) => clip.isBonus).length,
      maxPossiblePoints: this.maximumPoints(),
      bonusIntroDeadlineAt: this.phase === 'BONUS_INTRO' && !this.paused ? this.scheduled?.at ?? null : null,
      bonusIntroRemainingMs: this.phase === 'BONUS_INTRO' && this.paused ? this.pausedAction?.remaining ?? null : null,
      voteDurationMs: this.voteDurationMs,
      videoFadeDeadlineAt: this.phase === 'VIDEO_FADE_IN' && !this.paused ? this.scheduled?.at ?? null : null,
      videoFadeRemainingMs: this.phase === 'VIDEO_FADE_IN' && this.paused ? this.pausedAction?.remaining ?? null : null,
      leaderboardDurationMs: this.leaderboardDurationMs,
      leaderboardDeadlineAt: this.phase === 'LEADERBOARD' && !this.paused ? this.scheduled?.at ?? null : null,
      leaderboardRemainingMs: this.phase === 'LEADERBOARD' && this.paused ? this.pausedAction?.remaining ?? null : null,
      highlights: this.phase === 'FINAL_RESULTS' ? this.getHighlights() : [],
      award: awardIndex >= 0 ? calculateAwards(this.rankedPlayers().map((player) => this.publicPlayer(player)), this.history)[awardIndex] : null,
      awardDeadlineAt: awardIndex >= 0 && !this.paused ? this.scheduled?.at ?? null : null,
      awardRemainingMs: awardIndex >= 0 && this.paused ? this.pausedAction?.remaining ?? null : null,
      gameOverDeadlineAt: this.phase === 'GAME_OVER' && !this.paused ? this.scheduled?.at ?? null : null,
      gameOverRemainingMs: this.phase === 'GAME_OVER' && this.paused ? this.pausedAction?.remaining ?? null : null,
      finalRevealStartedAt: this.finalRevealStartedAt,
      finalRevealComplete: this.finalRevealComplete,
      currentClip: this.clipView(this.currentClip),
      nextClip: this.clipView(this.rounds[this.roundIndex + (this.phase === 'BONUS_INTRO' ? 0 : 1)] ?? null),
      joinUrl,
      deadlineAt: this.deadlineAt,
      countdownEndsAt: this.countdownEndsAt,
      voteCount: eligibleVoters.length - pendingVoters.length,
      eligibleVoteCount: eligibleVoters.length,
      waitingForPlayerName: this.phase === 'VOTING' && pendingVoters.length === 1 ? pendingVoters[0].name : null,
      reveal: revealVisible ? this.voteReveal() : null,
      result: resultVisible && this.currentClip
        ? { outcome: this.currentClip.outcome, winners: this.correctPlayers().map((player) => this.revealPlayer(player)) }
        : null,
      message: this.message,
      devMode: this.devMode,
    };
  }

  playerState(playerId: string): PlayerGameState {
    const player = this.players.get(playerId) ?? null;
    const resultVisible = this.phase === 'ROUND_RESULT' || this.phase === 'LEADERBOARD' || this.phase === 'FINAL_RESULTS';
    return {
      phase: this.phase,
      paused: this.paused,
      player: player ? this.publicPlayer(player) : null,
      currentPlayerName: this.currentClip?.playerName ?? null,
      roundIndex: this.roundIndex,
      totalRounds: this.rounds.length,
      bonusRoundCount: this.rounds.filter((clip) => clip.isBonus).length,
      isBonusRound: this.currentClip?.isBonus ?? false,
      maxPossiblePoints: this.maximumPoints(),
      bonusIntroDeadlineAt: this.phase === 'BONUS_INTRO' && !this.paused ? this.scheduled?.at ?? null : null,
      bonusIntroRemainingMs: this.phase === 'BONUS_INTRO' && this.paused ? this.pausedAction?.remaining ?? null : null,
      deadlineAt: this.deadlineAt,
      voteDurationMs: this.voteDurationMs,
      finalRevealStartedAt: this.finalRevealStartedAt,
      finalRevealCompleteAt: this.finalRevealStartedAt === null ? null : this.finalRevealStartedAt + GAME_CONFIG.finalRevealLeadMs + Math.max(0, this.players.size - 1) * GAME_CONFIG.finalRevealRowMs,
      finalRevealComplete: this.finalRevealComplete,
      voteLocked: this.phase === 'VOTING' ? player?.vote ?? null : null,
      personalResult: resultVisible ? player?.lastRoundResult ?? null : null,
      playerCount: this.players.size,
      message: this.message,
    };
  }

  private beginRound(): void {
    this.clearScheduled();
    this.clearBotTimers();
    this.currentClip = this.rounds[this.roundIndex] ?? null;
    this.phase = 'COUNTDOWN';
    this.deadlineAt = null;
    this.countdownEndsAt = null;
    this.roundScored = false;
    for (const player of this.players.values()) {
      player.vote = null;
      player.lastRoundResult = null;
    }
    this.onChange();
  }

  private beginNextRoundOrIntro(): void {
    if (this.rounds[this.roundIndex]?.isBonus && !this.bonusIntroShown) {
      this.clearScheduled();
      this.clearBotTimers();
      this.bonusIntroShown = true;
      this.currentClip = null;
      this.phase = 'BONUS_INTRO';
      this.deadlineAt = null;
      this.countdownEndsAt = null;
      this.schedule('bonus-intro-end', this.voteDurationMs);
      this.onChange();
      return;
    }
    this.beginRound();
  }

  private beginVoting(): void {
    this.phase = 'VOTING';
    this.deadlineAt = Date.now() + this.voteDurationMs;
    this.countdownEndsAt = null;
    this.schedule('voting-end', this.voteDurationMs);
    this.queueBotVotes(this.voteDurationMs);
    this.onChange();
  }

  private closeVotingIfComplete(): void {
    const eligible = [...this.players.values()].filter((player) => player.connected);
    if (eligible.every((player) => player.vote)) this.finishVoting();
  }

  private finishVoting(): void {
    if (this.phase !== 'VOTING') return;
    this.clearScheduled();
    this.clearBotTimers();
    this.deadlineAt = null;
    this.phase = 'VOTE_REVEAL';
    this.schedule('vote-reveal-end', Math.max(GAME_CONFIG.voteRevealDurationMs, this.players.size * 500 + 500) + GAME_CONFIG.voteRevealExtraHoldMs);
    this.onChange();
  }

  private beginVideoFade(): void {
    this.phase = 'VIDEO_FADE_IN';
    this.schedule('video-fade-end', GAME_CONFIG.videoFadeDurationMs + GAME_CONFIG.videoFadeHoldMs);
    this.onChange();
  }

  private scoreRound(): void {
    if (this.roundScored || !this.currentClip) return;
    this.roundScored = true;
    const voters = [...this.players.values()].filter((player) => player.vote);
    const correctVoters = voters.filter((player) => player.vote === this.currentClip!.outcome);
    const otherCount = voters.length - correctVoters.length;
    const correctIds = correctVoters.map((player) => player.id);
    this.history.push({
      playerName: this.currentClip.playerName,
      outcome: this.currentClip.outcome,
      correct: correctIds,
      incorrectCount: otherCount,
      minority: correctIds.length < otherCount ? correctIds : [],
      split: voters.length > 0 && correctIds.length === otherCount,
    });
    for (const player of this.players.values()) player.previousRank = player.rank;
    for (const player of this.players.values()) {
      const correct = player.vote === this.currentClip.outcome;
      if (correct) {
        const points = this.currentClip.isBonus ? GAME_CONFIG.bonusPointMultiplier : 1;
        player.score += points;
        player.correct += 1;
        player.lastRoundResult = { correct: true, voted: true, points, outcome: this.currentClip.outcome };
      } else if (player.vote) {
        player.incorrect += 1;
        player.lastRoundResult = { correct: false, voted: true, points: 0, outcome: this.currentClip.outcome };
      } else {
        player.missed += 1;
        player.lastRoundResult = { correct: false, voted: false, points: 0, outcome: this.currentClip.outcome };
      }
    }
    this.recalculateRanks();
  }

  private getHighlights(): string[] {
    let best = 0; let names: string[] = [];
    for (const player of this.players.values()) {
      let streak = 0; let longest = 0;
      for (const round of this.history) { streak = round.correct.includes(player.id) ? streak + 1 : 0; longest = Math.max(longest, streak); }
      if (longest > best) { best = longest; names = [player.name]; } else if (longest && longest === best) names.push(player.name);
    }
    const minority = this.history.flatMap((round) => round.minority).map((id) => this.players.get(id)?.name).filter(Boolean);
    const splits = this.history.filter((round) => round.split).length;
    return [best ? `LONGEST STREAK: ${names.join(', ')} · ${best}` : 'LONGEST STREAK: NO CORRECT PICKS', minority.length ? `AGAINST THE CROWD: ${[...new Set(minority)].join(', ')}` : 'AGAINST THE CROWD: NO MINORITY CORRECT PICKS', `EVEN SPLITS: ${splits} ROUND${splits === 1 ? '' : 'S'}`];
  }

  private advanceAfterLeaderboard(): void {
    this.clearScheduled();
    this.roundIndex += 1;
    if (this.roundIndex >= this.rounds.length) {
      this.currentClip = null;
      this.deadlineAt = null;
      this.countdownEndsAt = null;
      this.beginAwards();
      return;
    }
    this.beginNextRoundOrIntro();
  }

  private advanceAfterResult(): void {
    if (this.roundIndex + 1 >= this.rounds.length) {
      this.currentClip = null;
      this.beginAwards();
      return;
    }
    this.phase = 'LEADERBOARD';
    this.schedule('leaderboard-end', this.leaderboardDurationMs);
    this.onChange();
  }

  private beginAwards(): void {
    this.phase = 'GAME_OVER';
    this.schedule('game-over-end', this.leaderboardDurationMs);
    this.onChange();
  }

  private showAward(index: number): void {
    this.phase = awardPhases[index];
    this.finalRevealStartedAt = null;
    this.finalRevealComplete = false;
    this.schedule('award-end', this.voteDurationMs);
    this.onChange();
  }

  private advanceAward(): void {
    const index = awardPhases.indexOf(this.phase);
    if (index < 0) return;
    if (index < awardPhases.length - 1) return this.showAward(index + 1);
    this.phase = 'FINAL_RESULTS';
    this.finalRevealStartedAt = Date.now();
    this.finalRevealComplete = false;
    this.schedule('final-reveal-complete', GAME_CONFIG.finalRevealLeadMs + Math.max(0, this.players.size - 1) * GAME_CONFIG.finalRevealRowMs);
    this.onChange();
  }

  private schedule(action: TimerAction, delay: number): void {
    this.clearScheduled();
    const safeDelay = Math.max(0, delay);
    const at = Date.now() + safeDelay;
    const handle = setTimeout(() => {
      if (!this.scheduled || this.scheduled.action !== action || this.paused) return;
      this.scheduled = null;
      this.runScheduledAction(action);
    }, safeDelay);
    this.scheduled = { action, at, handle };
  }

  private clearScheduled(): void {
    if (this.scheduled) clearTimeout(this.scheduled.handle);
    this.scheduled = null;
  }

  private runScheduledAction(action: TimerAction): void {
    switch (action) {
      case 'countdown-end':
        if (this.phase !== 'COUNTDOWN') return;
        this.countdownEndsAt = null;
        this.phase = 'VIDEO_PLAYING';
        this.onChange();
        return;
      case 'voting-end':
        this.finishVoting();
        return;
      case 'vote-reveal-end':
        if (this.phase === 'VOTE_REVEAL') this.beginVideoFade();
        return;
      case 'video-fade-end':
        if (this.phase !== 'VIDEO_FADE_IN') return;
        this.phase = 'VIDEO_RESUMING';
        this.onChange();
        return;
      case 'result-end':
        if (this.phase !== 'ROUND_RESULT') return;
        this.advanceAfterResult();
        return;
      case 'leaderboard-end':
        if (this.phase === 'LEADERBOARD') this.advanceAfterLeaderboard();
        return;
      case 'bonus-intro-end':
        if (this.phase === 'BONUS_INTRO') this.beginRound();
        return;
      case 'award-end':
        if (awardPhases.includes(this.phase)) this.advanceAward();
        return;
      case 'game-over-end':
        if (this.phase === 'GAME_OVER') this.showAward(0);
        return;
      case 'final-reveal-complete':
        if (this.phase === 'FINAL_RESULTS') {
          this.finalRevealComplete = true;
          this.onChange();
        }
        return;
    }
  }

  private queueBotVotes(windowMs: number): void {
    if (this.phase !== 'VOTING') return;
    for (const player of this.players.values()) {
      if (!player.simulated || !player.connected || player.vote) continue;
      const delay = Math.max(200, Math.min(windowMs - 100, 550 + Math.random() * Math.max(500, windowMs - 900)));
      const timer = setTimeout(() => {
        this.botTimers.delete(timer);
        if (this.phase === 'VOTING' && !this.paused) this.castVote(player.id, Math.random() > 0.5 ? 'goal' : 'no_goal');
      }, delay);
      this.botTimers.add(timer);
    }
  }

  private clearBotTimers(): void {
    for (const timer of this.botTimers) clearTimeout(timer);
    this.botTimers.clear();
  }

  private rankedPlayers(): PlayerRecord[] {
    return [...this.players.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  }

  private recalculateRanks(): void {
    const ordered = this.rankedPlayers();
    let rank = 1;
    let lastScore: number | null = null;
    ordered.forEach((player, index) => {
      if (lastScore !== null && player.score !== lastScore) rank = index + 1;
      player.rank = rank;
      lastScore = player.score;
    });
  }

  private resetPlayerScore(player: PlayerRecord): void {
    player.score = 0;
    player.correct = 0;
    player.incorrect = 0;
    player.missed = 0;
    player.rank = 1;
    player.previousRank = 1;
    player.vote = null;
    player.lastRoundResult = null;
  }

  private correctPlayers(): PlayerRecord[] {
    return this.currentClip ? [...this.players.values()].filter((player) => player.vote === this.currentClip?.outcome) : [];
  }

  private voteReveal(): HostGameState['reveal'] {
    const all = [...this.players.values()];
    return {
      goal: all.filter((player) => player.vote === 'goal').map((player) => this.revealPlayer(player)),
      noGoal: all.filter((player) => player.vote === 'no_goal').map((player) => this.revealPlayer(player)),
      noVote: all.filter((player) => !player.vote).map((player) => this.revealPlayer(player)),
    };
  }

  private clipView(clip: Clip | null): ClipView | null {
    if (!clip) return null;
    return { id: clip.id, playerName: clip.playerName, pauseAt: clip.pauseAt, videoUrl: `/api/video/${clip.id}`, isBonus: clip.isBonus };
  }

  private regularClipCount(): number { return this.clips.filter((clip) => !clip.isBonus).length; }
  private bonusClipCount(): number { return this.clips.filter((clip) => clip.isBonus).length; }
  private maximumPoints(): number { return this.rounds.reduce((total, clip) => total + (clip.isBonus ? GAME_CONFIG.bonusPointMultiplier : 1), 0); }

  private revealPlayer(player: PlayerRecord): VoteRevealPlayer {
    return { id: player.id, name: player.name, avatar: player.avatar, connected: player.connected };
  }

  private publicPlayer(player: PlayerRecord): PublicPlayer {
    return {
      id: player.id,
      name: player.name,
      avatar: player.avatar,
      connected: player.connected,
      score: player.score,
      correct: player.correct,
      incorrect: player.incorrect,
      missed: player.missed,
      rank: player.rank,
      previousRank: player.previousRank,
      simulated: player.simulated,
    };
  }
}
