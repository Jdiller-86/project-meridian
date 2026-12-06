import type { Civilization, GameState } from '../state/types.js';

import { BALANCE } from '@meridian/content';

export const ECONOMIC_TARGET = BALANCE.economy.victoryGold;

/** Part of the gold invested in the economy that counts toward the economic goal, capped by BALANCE.economy. */
export function investmentCredit(civ: Civilization): number {
  const { investmentPercent, investmentCapPercent } = BALANCE.economy;
  return Math.min(Math.floor((civ.investedGold ?? 0) * investmentPercent / 100), Math.floor(ECONOMIC_TARGET * investmentCapPercent / 100));
}

/**
 * Net worth measured against the economic goal: the treasury plus the investment credit.
 * Spending on buildings, earthworks and railways no longer sets a builder back in full.
 */
export function economicWorth(civ: Civilization): number {
  return civ.gold + investmentCredit(civ);
}

/** Record gold a civilization has invested in its economy. */
export function recordInvestment(civ: Civilization, gold: number) {
  if (gold > 0) civ.investedGold = (civ.investedGold ?? 0) + gold;
}

export function isPlayerSeat(state: GameState, civ: Civilization): boolean {
  const index = state.civs.findIndex((c) => c.id === civ.id);
  return civ.isHuman || (index >= 0 && index < (state.sharedSeats ?? 0));
}

export function canFundAiExpense(state: GameState, civ: Civilization, cost: number, minimumGold = cost): boolean {
  const playerSeat = isPlayerSeat(state, civ);
  const reserve = !playerSeat && civ.unlockedTechs.includes('economics') && economicWorth(civ) >= ECONOMIC_TARGET ? ECONOMIC_TARGET : 0;
  return civ.gold >= minimumGold && economicWorth(civ) - cost >= reserve;
}
