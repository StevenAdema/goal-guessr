import type { AvatarStyle, Choice, GamePhase } from './config';

export type PublicPlayer = {
  id: string;
  name: string;
  avatar: AvatarStyle;
  connected: boolean;
  score: number;
  correct: number;
  incorrect: number;
  missed: number;
  rank: number;
  previousRank: number;
  simulated: boolean;
};

export type VoteRevealPlayer = Pick<PublicPlayer, 'id' | 'name' | 'avatar' | 'connected'>;

export type ClipView = {
  id: string;
  playerName: string;
  pauseAt: number;
  videoUrl: string;
  isBonus: boolean;
};

export type AwardKind = 'RELEGATED' | 'HOT_STREAK' | 'CLAIRVOYENT';
export type AwardView =
  | { kind: AwardKind; recipients: PublicPlayer[]; metric: string; detail: string }
  | { kind: 'CLAIRVOYENT'; recipients: PublicPlayer[]; soloCalls: { roundNumber: number; playerId: string; shot: string }[] };

export type HostGameState = {
  phase: GamePhase;
  paused: boolean;
  availableClips: number;
  availableBonusClips: number;
  players: PublicPlayer[];
  roundIndex: number;
  totalRounds: number;
  selectedRoundCount: number | 'all';
  selectedBonusCount: number;
  bonusRoundCount: number;
  maxPossiblePoints: number;
  bonusIntroDeadlineAt: number | null;
  bonusIntroRemainingMs: number | null;
  voteDurationMs: number;
  videoFadeDeadlineAt: number | null;
  videoFadeRemainingMs: number | null;
  leaderboardDurationMs: number;
  leaderboardDeadlineAt: number | null;
  leaderboardRemainingMs: number | null;
  highlights: string[];
  award: AwardView | null;
  awardDeadlineAt: number | null;
  awardRemainingMs: number | null;
  gameOverDeadlineAt: number | null;
  gameOverRemainingMs: number | null;
  finalRevealStartedAt: number | null;
  finalRevealComplete: boolean;
  currentClip: ClipView | null;
  nextClip: ClipView | null;
  joinUrl: string;
  deadlineAt: number | null;
  countdownEndsAt: number | null;
  voteCount: number;
  eligibleVoteCount: number;
  waitingForPlayerName: string | null;
  reveal: { goal: VoteRevealPlayer[]; noGoal: VoteRevealPlayer[]; noVote: VoteRevealPlayer[] } | null;
  result: { outcome: Choice; winners: VoteRevealPlayer[] } | null;
  message: string | null;
  devMode: boolean;
};

export type PlayerGameState = {
  phase: GamePhase;
  paused: boolean;
  player: PublicPlayer | null;
  currentPlayerName: string | null;
  roundIndex: number;
  totalRounds: number;
  bonusRoundCount: number;
  isBonusRound: boolean;
  maxPossiblePoints: number;
  bonusIntroDeadlineAt: number | null;
  bonusIntroRemainingMs: number | null;
  deadlineAt: number | null;
  voteDurationMs: number;
  finalRevealStartedAt: number | null;
  finalRevealCompleteAt: number | null;
  finalRevealComplete: boolean;
  voteLocked: Choice | null;
  personalResult: { correct: boolean; voted: boolean; points: number; outcome: Choice } | null;
  playerCount: number;
  message: string | null;
};

export type JoinResponse = { ok: true; player: PublicPlayer } | { ok: false; error: string };
