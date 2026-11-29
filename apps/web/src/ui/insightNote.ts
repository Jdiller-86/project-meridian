import { availableInsight, type Civilization, type GameState } from '@meridian/sim-core';

export function insightNote(state: GameState, civ: Civilization, action: string) {
  const insight = availableInsight(state, civ, action);
  return insight ? ' · Saves ' + insight.amount + ' science on ' + insight.tech.name : '';
}
