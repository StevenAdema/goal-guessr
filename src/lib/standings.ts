/** Assign table labels by row, with promotion taking priority if the zones overlap. */
export function finalTableDesignation(index: number, playerCount: number): 'promoted' | 'relegated' | null {
  if (index < 0 || index >= playerCount) return null;
  if (index < 2) return 'promoted';
  return index >= playerCount - 2 ? 'relegated' : null;
}
