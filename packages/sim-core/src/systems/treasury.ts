import type { Civilization, GameState } from '../state/types.js';

export const ECONOMIC_TARGET = 15_000;

export function isPlayerSeat(state: GameState, civ: Civilization): boolean {
  return civ.isHuman || state.civs.indexOf(civ) < (state.sharedSeats ?? 0);
}

export function canFundAiExpense(state: GameState, civ: Civilization, cost: number, minimumGold = cost): boolean {
  const playerSeat = isPlayerSeat(state, civ);
  const reserve = !playerSeat && civ.unlockedTechs.includes('economics') && civ.gold >= ECONOMIC_TARGET ? ECONOMIC_TARGET : 0;
  return civ.gold >= minimumGold && civ.gold - cost >= reserve;
}
