import { CIVS_BY_ID } from '@meridian/content';
import { atWar, relation, type GameState, type Relation } from '@meridian/sim-core';

export function courtStatus(pair: Relation, turn: number) {
  if (pair.status === 'war') return 'At war';
  if (pair.status === 'alliance') return 'Allied';
  if ((pair.friendshipUntil ?? 0) > turn) return 'Declared friends';
  if ((pair.denouncedUntil ?? 0) > turn) return 'Denounced';
  return 'At peace';
}

export function unitAllegiance(state: GameState, observerId: string, ownerId: string) {
  const owner = state.civs.find(civ => civ.id === ownerId);
  const civ = owner && CIVS_BY_ID[owner.templateId];
  const pair = relation(state, observerId, ownerId);
  const treaty = atWar(state, observerId, ownerId) ? 'war' : pair.status;
  const stance = treaty === 'war' ? 'At war' : courtStatus(pair, state.turn);
  return { name: civ?.name ?? 'Barbarians', color: civ?.color ?? '#a54e39', treaty, stance };
}
