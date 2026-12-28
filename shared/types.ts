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
};

export type HostGameState = {
  phase: GamePhase;
  paused: boolean;
  availableClips: number;
  players: PublicPlayer[];
  roundIndex: number;
  totalRounds: number;
  selectedRoundCount: number | 'all';
  voteDurationMs: number;
  leaderboardDurationMs: number;
  leaderboardDeadlineAt: number | null;
  leaderboardRemainingMs: number | null;
  highlights: string[];
  currentClip: ClipView | null;
  nextClip: ClipView | null;
  joinUrl: string;
  deadlineAt: number | null;
  countdownEndsAt: number | null;
  voteCount: number;
  eligibleVoteCount: number;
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
  deadlineAt: number | null;
  voteDurationMs: number;
  voteLocked: Choice | null;
  personalResult: { correct: boolean; points: number; outcome: Choice } | null;
  playerCount: number;
  message: string | null;
};

export type JoinResponse = { ok: true; player: PublicPlayer } | { ok: false; error: string };
