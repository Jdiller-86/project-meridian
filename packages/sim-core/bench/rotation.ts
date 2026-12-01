/**
 * Rotate the player slot through a fixed civilization list. Rivals stay on the
 * normal AI path: the benchmark must never pass them through `otherPlayers`,
 * which is the hotseat/human roster and gives them human starts.
 */
export function rotatedRoster(seats: readonly string[], game: number, civCount: number) {
  if (!seats.length) throw new Error('Expected at least one civilization');
  const offset = game % seats.length;
  const roster = [...seats.slice(offset), ...seats.slice(0, offset)];
  return {
    offset,
    player: roster[0]!,
    aiRivals: roster.slice(1, civCount),
  };
}
