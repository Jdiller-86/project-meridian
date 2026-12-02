import { UNITS_BY_ID } from '@meridian/content';
import type { GameState, SimEvent, Unit } from '@meridian/sim-core';

type Battle = Extract<SimEvent, {type:'COMBAT_RESOLVED' | 'RANGED_ATTACK_RESOLVED'}>;

function unitName(unit: Unit | undefined, fallback: string) {
  return unit ? UNITS_BY_ID[unit.typeId]!.name + (unit.isArmy ? ' Army' : '') : fallback;
}

// Ownership and unit names must come from before casualties are removed.
export function playerCombatants(before: GameState, event: Battle, player: string) {
  const attacker = before.units[event.attackerId];
  const defender = event.defenderId ? before.units[event.defenderId] : undefined;
  const defenderOwner = defender?.ownerCivId ?? event.siteOwnerId;
  const attacking = attacker?.ownerCivId === player;
  if (!attacking && defenderOwner !== player) return;
  return {
    attacking,
    attacker: unitName(attacker, 'Attacker'),
    defender: unitName(defender, 'Garrison'),
    civIds: [attacker?.ownerCivId, defenderOwner].filter((id): id is string => !!id),
  };
}
