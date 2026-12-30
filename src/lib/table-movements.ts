import type { PublicPlayer } from '../../shared/types';

type Standing = Pick<PublicPlayer, 'id' | 'name' | 'rank' | 'previousRank'>;

export const MAX_MOVEMENTS_PER_PAGE = 3;

export function movementPage(elapsedMs: number, availableMs: number, count: number, perPage = MAX_MOVEMENTS_PER_PAGE): number {
  const pages = Math.max(1, Math.ceil(count / perPage));
  return Math.min(pages - 1, Math.floor(Math.max(0, elapsedMs) / Math.max(1, availableMs) * pages));
}

const places = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth'];

function names(players: Standing[]): string {
  if (players.length === 1) return players[0].name;
  if (players.length === 2) return `${players[0].name} and ${players[1].name}`;
  return `${players[0].name} and ${players.length - 1} others`;
}

/** Describe changes in relative position, including ties where rank itself stays unchanged. */
export function describeTableMovements(players: Standing[]): string[] {
  const messages: string[] = [];
  for (const player of players) {
    const others = players.filter((other) => other.id !== player.id);
    const passed = others.filter((other) => player.previousRank > other.previousRank && player.rank < other.rank);
    const pulledAhead = others.filter((other) => player.previousRank === other.previousRank && player.rank < other.rank);
    const joined = others.filter((other) => player.previousRank > other.previousRank && player.rank === other.rank);
    const place = places[player.rank - 1] ?? `${player.rank}th`;
    const shared = others.some((other) => other.rank === player.rank);
    const ahead = [...passed, ...pulledAhead];
    if (ahead.length && joined.length) {
      const verb = pulledAhead.length ? 'moves ahead of' : 'overtakes';
      messages.push(`${player.name} ${verb} ${names(ahead)} and joins ${names(joined)} in a tie for ${place} place.`);
    } else if (ahead.length) {
      const verb = pulledAhead.length ? 'moves ahead of' : 'overtakes';
      messages.push(`${player.name} ${verb} ${names(ahead)} for ${shared ? 'a share of ' : ''}${place} place.`);
    } else if (joined.length) {
      messages.push(`${player.name} joins ${names(joined)} in a tie for ${place} place.`);
    } else if (player.rank < player.previousRank) {
      messages.push(`${player.name} moves up to ${shared ? 'a tie for ' : ''}${place} place.`);
    }
  }
  return messages;
}
