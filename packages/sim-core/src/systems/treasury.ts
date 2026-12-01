import type { Civilization, GameState } from '../state/types.js';

import { BALANCE } from '@meridian/content';

export const ECONOMIC_TARGET = BALANCE.economy.victoryGold;

export function isPlayerSeat(state: GameState, civ: Civilization): boolean {
  const index = state.civs.findIndex((c) => c.id === civ.id);
  return civ.isHuman || (index >= 0 && index < (state.sharedSeats ?? 0));
}

export function canFundAiExpense(state: GameState, civ: Civilization, cost: number, minimumGold = cost): boolean {
  const playerSeat = isPlayerSeat(state, civ);
  const reserve = !playerSeat && civ.unlockedTechs.includes('economics') && civ.gold >= ECONOMIC_TARGET ? ECONOMIC_TARGET : 0;
  return civ.gold >= minimumGold && civ.gold - cost >= reserve;
}
