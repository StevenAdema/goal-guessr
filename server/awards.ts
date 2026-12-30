import type { Choice } from '../shared/config.js';
import type { AwardView, PublicPlayer } from '../shared/types.js';

export type RoundHistory = {
  playerName: string;
  outcome: Choice;
  correct: string[];
  incorrectCount: number;
  minority: string[];
  split: boolean;
};

const nameList = new Intl.ListFormat('en', { type: 'conjunction' });

function clairvoyentAward(players: PublicPlayer[], rounds: RoundHistory[]): AwardView {
  const qualifying = rounds
    .map((round, index) => ({ ...round, roundNumber: index + 1 }))
    .filter((round) => round.correct.length > 0 && round.correct.length < round.incorrectCount);
  if (!qualifying.length) {
    return { kind: 'CLAIRVOYENT', recipients: [], metric: 'NO AWARD', detail: 'NO CORRECT MINORITY PREDICTIONS' };
  }

  const solos = qualifying.filter((round) => round.correct.length === 1);
  const shot = (round: RoundHistory) => `${round.playerName} ${round.outcome === 'goal' ? 'goal' : 'miss'}`;
  if (solos.length > 1) {
    const winnerIds = new Set(solos.map((round) => round.correct[0]));
    return {
      kind: 'CLAIRVOYENT',
      recipients: players.filter((player) => winnerIds.has(player.id)),
      soloCalls: solos.map((round) => ({
        roundNumber: round.roundNumber,
        playerId: round.correct[0],
        shot: shot(round),
      })),
    };
  }

  // Compare incorrect votes per correct vote exactly. Keep the first round on a tie.
  const winner = solos[0] ?? qualifying.reduce((best, round) =>
    round.incorrectCount * best.correct.length > best.incorrectCount * round.correct.length ? round : best,
  );
  const recipients = players.filter((player) => winner.correct.includes(player.id));
  const names = nameList.format(recipients.map((player) => player.name));
  return {
    kind: 'CLAIRVOYENT',
    recipients,
    metric: `ROUND ${winner.roundNumber}`,
    detail: `For the ${shot(winner)}, ${names} made the correct call when all other voters disagreed.`,
  };
}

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

  return [
    { kind: 'RELEGATED', recipients: relegated, metric: relegated.length ? `${lowestScore} ${lowestScore === 1 ? 'POINT' : 'POINTS'}` : 'NO AWARD', detail: relegated.length > 1 ? 'TIED FOR THE LOWEST SCORE' : relegated.length ? 'THE LOWEST SCORE THIS MATCH' : 'NO COMPLETED ROUNDS' },
    { kind: 'HOT_STREAK', recipients: streakWinners, metric: bestStreak ? `${bestStreak} IN A ROW` : 'NO AWARD', detail: bestStreak ? 'THE LONGEST RUN OF CORRECT PREDICTIONS' : 'NO CORRECT PREDICTIONS THIS MATCH' },
    clairvoyentAward(players, rounds),
  ];
}
