export const GAME_CONFIG = {
  port: Number(process.env.PORT ?? 3000),
  maxPlayers: 15,
  maxBonusClips: 5,
  bonusPointMultiplier: 2,
  voteDurationMs: 10_000,
  voteRevealDurationMs: 3_000,
  voteRevealExtraHoldMs: 1_000,
  videoFadeDurationMs: 1_500,
  videoFadeHoldMs: 500,
  resultDurationMs: 3_000,
  leaderboardDurationMs: 7_000,
  awardDurationMultiplier: 1.5,
  countdownDurationMs: 3_000,
  finalRevealLeadMs: 2_000,
  finalRevealRowMs: 2_000,
  videoLoadTimeoutMs: 15_000,
  reconnectGraceMs: 60_000,
  roundOptions: [1, 5, 10, 15, 20] as const,
  videoDirectory: 'data/videos',
} as const;

export type GamePhase =
  | 'LOBBY'
  | 'COUNTDOWN'
  | 'VIDEO_PLAYING'
  | 'VOTING'
  | 'VOTE_REVEAL'
  | 'VIDEO_FADE_IN'
  | 'VIDEO_RESUMING'
  | 'ROUND_RESULT'
  | 'LEADERBOARD'
  | 'BONUS_INTRO'
  | 'GAME_OVER'
  | 'AWARD_RELEGATED'
  | 'AWARD_HOT_STREAK'
  | 'AWARD_CLAIRVOYENT'
  | 'FINAL_RESULTS';

export type Choice = 'goal' | 'no_goal';
export type Reaction = 'cheer' | 'boo';

export const REACTION_PHASES: readonly GamePhase[] = ['VIDEO_RESUMING', 'ROUND_RESULT', 'LEADERBOARD'];

export type AvatarStyle = {
  base: string;
  stripe: string;
  trim: string;
  pattern: 'stripe' | 'hoop' | 'split' | 'chevron' | 'solid';
};

export const AVATARS: AvatarStyle[] = [
  { base: '#FFD32A', stripe: '#123F9C', trim: '#F2F5FA', pattern: 'stripe' },
  { base: '#20D66B', stripe: '#07152F', trim: '#F2F5FA', pattern: 'hoop' },
  { base: '#F43D4E', stripe: '#FFD32A', trim: '#07152F', pattern: 'split' },
  { base: '#008CFF', stripe: '#F2F5FA', trim: '#FFD32A', pattern: 'chevron' },
  { base: '#F2F5FA', stripe: '#123F9C', trim: '#F43D4E', pattern: 'stripe' },
  { base: '#FF8A1F', stripe: '#07152F', trim: '#FFD32A', pattern: 'hoop' },
  { base: '#A8E7FF', stripe: '#123F9C', trim: '#F2F5FA', pattern: 'split' },
  { base: '#E73E74', stripe: '#07152F', trim: '#FFD32A', pattern: 'chevron' },
  { base: '#7EE5AB', stripe: '#F2F5FA', trim: '#123F9C', pattern: 'solid' },
  { base: '#7253CF', stripe: '#FFD32A', trim: '#F2F5FA', pattern: 'stripe' },
  { base: '#00B8B8', stripe: '#07152F', trim: '#FFD32A', pattern: 'hoop' },
  { base: '#F7E47E', stripe: '#F43D4E', trim: '#07152F', pattern: 'split' },
  { base: '#2C70D7', stripe: '#FF8A1F', trim: '#F2F5FA', pattern: 'chevron' },
  { base: '#EF6B49', stripe: '#123F9C', trim: '#FFD32A', pattern: 'solid' },
  { base: '#D8DDE7', stripe: '#07152F', trim: '#20D66B', pattern: 'stripe' },
];
