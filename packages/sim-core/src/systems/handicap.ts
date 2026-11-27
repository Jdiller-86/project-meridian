import { DIFFICULTIES } from '@meridian/content';
import type { GameState, Civilization } from '../state/types.js';

export function campaignHandicap(state: Pick<GameState, 'campaignOptions' | 'difficulty'>, civ: Pick<Civilization, 'isHuman' | 'templateId'>) {
  // Earlier saves applied the difficulty bonus only when the treasury was created.
  const level = DIFFICULTIES[state.campaignOptions ? state.difficulty ?? 'Prince' : 'Prince'];
  return civ.templateId !== 'barbarians' && level.beneficiary === (civ.isHuman ? 'player' : 'rival')
    ? level : DIFFICULTIES.Prince;
}
