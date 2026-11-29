import type { Civilization, GameState } from '../state/types.js';

export const ECONOMIC_TARGET = 20_000;

export function canFundAiExpense(state: GameState, civ: Civilization, cost: number, minimumGold = cost): boolean {
  const playerSeat = civ.isHuman || state.civs.indexOf(civ) < (state.sharedSeats ?? 0);
  const reserve = !playerSeat && civ.unlockedTechs.includes('economics') && civ.gold >= ECONOMIC_TARGET ? ECONOMIC_TARGET : 0;
  return civ.gold >= minimumGold && civ.gold - cost >= reserve;
}
