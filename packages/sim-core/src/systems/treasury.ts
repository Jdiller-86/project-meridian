import type { Civilization, GameState } from '../state/types.js';

export function isPlayerSeat(state: GameState, civ: Civilization): boolean {
  const index = state.civs.findIndex((c) => c.id === civ.id);
  return civ.isHuman || (index >= 0 && index < (state.sharedSeats ?? 0));
}

export function canFundAiExpense(_state: GameState, civ: Civilization, cost: number, minimumGold = cost): boolean {
  return civ.gold >= minimumGold && civ.gold >= cost;
}
