/** Cycle every civilization through every starting position. The designated
 * player seat also advances after each complete cycle (relevant to proxies). */
export function rotatedRoster(seats: readonly string[], game: number, civCount: number) {
  if (!seats.length) throw new Error('Expected at least one civilization');
  const offset = game % seats.length;
  const roster = [...seats.slice(offset), ...seats.slice(0, offset)].slice(0, civCount);
  const playerSeat = Math.floor(game / seats.length) % roster.length;
  return {
    playerSeat,
    player: roster[playerSeat]!,
    aiRivals: roster.filter((_, seat) => seat !== playerSeat),
  };
}
