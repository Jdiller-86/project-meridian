import { createInitialGameState, type Difficulty } from '../src/index.js';

// Tactical fixtures need cities and armies available for orders on turn one.
export function established(seed: number, width?: number, height?: number, civs?: number, player?: string, difficulty?: Difficulty) {
  return createInitialGameState(seed, width, height, civs, player, difficulty,
    {worldType: 'Frontier', startingForces: 'Established'});
}
