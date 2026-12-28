import type { AwardView, PublicPlayer } from '../shared/types.js';

export type RoundHistory = {
  correct: string[];
  incorrectCount: number;
  minority: string[];
  split: boolean;
};

/** Missed votes do not contribute to the minority ratio, but do break a streak. */
export function calculateAwards(players: PublicPlayer[], rounds: RoundHistory[]): AwardView[] {
  const lowestScore = players.length ? Math.min(...players.map((player) => player.score)) : 0;
  const relegated = rounds.length ? players.filter((player) => player.score === lowestScore) : [];

  const streaks = players.map((player) => {
    let current = 0;
    let longest = 0;
    for (const round of rounds) {
      current = round.correct.includes(player.id) ? current + 1 : 0;
      longest = Math.max(longest, current);
    }
    return { player, longest };
  });
  const bestStreak = Math.max(0, ...streaks.map(({ longest }) => longest));
  const streakWinners = bestStreak ? streaks.filter(({ longest }) => longest === bestStreak).map(({ player }) => player) : [];

  const minorityRounds = rounds.filter((round) => round.correct.length > 0 && round.correct.length < round.incorrectCount);
  const soloRounds = minorityRounds.filter((round) => round.correct.length === 1);
  const candidates = soloRounds.length ? soloRounds : minorityRounds;
  // Compare fractions exactly: correct / (correct + incorrect).
  const bestRound = candidates.reduce<RoundHistory | null>((best, round) => {
    if (!best || round.correct.length * (best.correct.length + best.incorrectCount) < best.correct.length * (round.correct.length + round.incorrectCount)) return round;
    return best;
  }, null);
  const equallyStrong = bestRound ? candidates.filter((round) =>
    round.correct.length * (bestRound.correct.length + bestRound.incorrectCount) === bestRound.correct.length * (round.correct.length + round.incorrectCount),
  ) : [];
  const clairvoyants = players.filter((player) => equallyStrong.some((round) => round.correct.includes(player.id)));
  const minorityPercent = bestRound ? Math.round((bestRound.correct.length / (bestRound.correct.length + bestRound.incorrectCount)) * 100) : 0;

  return [
    { kind: 'RELEGATED', recipients: relegated, metric: relegated.length ? `${lowestScore} ${lowestScore === 1 ? 'POINT' : 'POINTS'}` : 'NO AWARD', detail: relegated.length > 1 ? 'TIED FOR THE LOWEST SCORE' : relegated.length ? 'THE LOWEST SCORE THIS MATCH' : 'NO COMPLETED ROUNDS' },
    { kind: 'HOT_STREAK', recipients: streakWinners, metric: bestStreak ? `${bestStreak} IN A ROW` : 'NO AWARD', detail: bestStreak ? 'THE LONGEST RUN OF CORRECT PREDICTIONS' : 'NO CORRECT PREDICTIONS THIS MATCH' },
    { kind: 'CLAIRVOYENT', recipients: clairvoyants, metric: bestRound ? `${minorityPercent}% CORRECT` : 'NO AWARD', detail: bestRound ? 'THE BOLDEST CORRECT MINORITY PICK' : 'NO CORRECT MINORITY PREDICTIONS' },
  ];
}
