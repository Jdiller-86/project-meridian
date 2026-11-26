/**
 * Pure Mulberry32 PRNG step.
 * Returns a deterministic float in [0, 1) and the next 32-bit integer state.
 */
export function mulberry32Step(state: number): { value: number; nextState: number } {
  const nextState = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(nextState ^ (nextState >>> 15), nextState | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, nextState };
}

/**
 * Advances `state.rngState` deterministically and returns a float in [0, 1).
 */
export function nextRandom(state: { rngState: number }): number {
  const step = mulberry32Step(state.rngState);
  state.rngState = step.nextState;
  return step.value;
}

/**
 * Advances `state.rngState` deterministically and returns an integer in [min, max] inclusive.
 */
export function nextInt(state: { rngState: number }, min: number, max: number): number {
  return min + Math.floor(nextRandom(state) * (max - min + 1));
}
