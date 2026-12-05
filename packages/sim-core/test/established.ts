import { VICTORY_STAGES } from '@meridian/content';
import { createInitialGameState, type Civilization, type Difficulty } from '../src/index.js';

/** Marks every victory stage earned, so a test measuring exact gold or science is not paid a stage reward. */
export function stagesEarned(civ: Civilization) {
  civ.victoryStages = Object.values(VICTORY_STAGES).flat().map(s => s.id);
}

// Tactical fixtures need cities and armies available for orders on turn one.
export function established(seed: number, width?: number, height?: number, civs?: number, player?: string, difficulty?: Difficulty) {
  return createInitialGameState(seed, width, height, civs, player, difficulty,
    {worldType: 'Frontier', startingForces: 'Established'});
}
