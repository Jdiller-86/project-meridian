import { CIVS_BY_ID } from '@meridian/content';
import { atWar, relation, type GameState } from '@meridian/sim-core';

export const treatyLabels = { war: 'At war', peace: 'At peace', alliance: 'Allied' } as const;

export function unitAllegiance(state: GameState, observerId: string, ownerId: string) {
  const owner = state.civs.find(civ => civ.id === ownerId);
  const civ = owner && CIVS_BY_ID[owner.templateId];
  const treaty = atWar(state, observerId, ownerId) ? 'war' : relation(state, observerId, ownerId).status;
  return { name: civ?.name ?? 'Barbarians', color: civ?.color ?? '#a54e39', treaty };
}
