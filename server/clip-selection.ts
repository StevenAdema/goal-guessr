import type { Clip } from './clips.js';

const shuffle = <T,>(source: T[], random: () => number): T[] => {
  const result = [...source];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
};

/** Balance the combined outcome mix while keeping regular and bonus quotas fixed. */
export function selectBalancedClips(clips: Clip[], normalCount: number, bonusCount: number, random: () => number = Math.random): Clip[] {
  const regular = clips.filter((clip) => !clip.isBonus);
  const bonus = clips.filter((clip) => clip.isBonus);
  if (!Number.isInteger(normalCount) || normalCount < 0 || normalCount > regular.length || !Number.isInteger(bonusCount) || bonusCount < 0 || bonusCount > bonus.length) throw new RangeError('Invalid clip selection counts');
  const regularGoals = shuffle(regular.filter((clip) => clip.outcome === 'goal'), random);
  const regularMisses = shuffle(regular.filter((clip) => clip.outcome === 'no_goal'), random);
  const bonusGoals = shuffle(bonus.filter((clip) => clip.outcome === 'goal'), random);
  const bonusMisses = shuffle(bonus.filter((clip) => clip.outcome === 'no_goal'), random);
  const choices: { regularGoals: number; bonusGoals: number }[] = [];
  let bestTotal = Infinity;
  let bestGroups = Infinity;
  for (let n = Math.max(0, normalCount - regularMisses.length); n <= Math.min(normalCount, regularGoals.length); n += 1) {
    for (let b = Math.max(0, bonusCount - bonusMisses.length); b <= Math.min(bonusCount, bonusGoals.length); b += 1) {
      const totalImbalance = Math.abs(2 * (n + b) - normalCount - bonusCount);
      const groupImbalance = Math.abs(2 * n - normalCount) + Math.abs(2 * b - bonusCount);
      if (totalImbalance < bestTotal || (totalImbalance === bestTotal && groupImbalance < bestGroups)) {
        bestTotal = totalImbalance;
        bestGroups = groupImbalance;
        choices.length = 0;
      }
      if (totalImbalance === bestTotal && groupImbalance === bestGroups) choices.push({ regularGoals: n, bonusGoals: b });
    }
  }
  const choice = choices[Math.floor(random() * choices.length)];
  const normalSelection = [...regularGoals.slice(0, choice.regularGoals), ...regularMisses.slice(0, normalCount - choice.regularGoals)];
  const bonusSelection = [...bonusGoals.slice(0, choice.bonusGoals), ...bonusMisses.slice(0, bonusCount - choice.bonusGoals)];
  return [...shuffle(normalSelection, random), ...shuffle(bonusSelection, random)];
}
