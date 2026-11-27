import { CIVS_BY_ID, HEALING, UNITS_BY_ID } from '@meridian/content';
import type { Civilization, GridCoord, Unit } from '../state/types.js';

export function maxMoves(civ: Civilization, id: string): number {
  const def = UNITS_BY_ID[id]!,
    effects = CIVS_BY_ID[civ.templateId]?.effects;
  return (
    def.move +
    (def.domain === 'naval' ? (effects?.navalMove ?? 0) : 0) +
    (id === 'tank' && civ.era === 4 ? (effects?.tankMove ?? 0) : 0) +
    (id === 'horseman' ? (effects?.horseMove ?? 0) : 0)
  );
}

export function createUnit(id: string, civ: Civilization, typeId: string, pos: GridCoord, isArmy = false): Unit {
  const hp = isArmy ? HEALING.armyHp : HEALING.unitHp;
  return {
    id, ownerCivId: civ.id, typeId, pos: { x: pos.x, y: pos.y },
    hp, maxHp: hp, movesLeft: maxMoves(civ, typeId), isArmy,
    veteranTier: 0, winsCount: 0, fortified: false, cargoUnitIds: [],
  };
}
