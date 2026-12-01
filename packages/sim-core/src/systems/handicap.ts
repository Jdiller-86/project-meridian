import { DIFFICULTIES } from '@meridian/content';
import type { GameState, Civilization } from '../state/types.js';

export function campaignHandicap(
  state: Pick<GameState, 'campaignOptions' | 'difficulty'> & Partial<Pick<GameState, 'civs' | 'sharedSeats'>>,
  civ: Pick<Civilization, 'isHuman' | 'templateId'> & Partial<Pick<Civilization, 'id'>>,
) {
  // Earlier saves applied the difficulty bonus only when the treasury was created.
  const level = DIFFICULTIES[state.campaignOptions ? state.difficulty ?? 'Prince' : 'Prince'];
  const seatIndex = civ.id && state.civs ? state.civs.findIndex((c) => c.id === civ.id) : -1;
  const playerSeat = civ.isHuman || (seatIndex >= 0 && seatIndex < (state.sharedSeats ?? 0));
  return civ.templateId !== 'barbarians' && level.beneficiary === (playerSeat ? 'player' : 'rival')
    ? level : DIFFICULTIES.Prince;
}
