import { CIVS_BY_ID, HEALING, RESOURCES_BY_ID, TERRAIN_BY_ID, UNITS_BY_ID } from '@meridian/content';
import { getTileIndex } from '../grid/iso.js';
import { availableResource } from './diplomacy.js';
import type { Civilization, GameState, GridCoord, ResourceId, Unit } from '../state/types.js';

export function maxMoves(civ: Civilization, id: string): number {
  const def = UNITS_BY_ID[id]!,
    effects = CIVS_BY_ID[civ.templateId]?.effects;
  return (
    def.move +
    (def.domain === 'naval' ? (effects?.navalMove ?? 0) : 0) +
    ((def.refitOf ?? id) === 'tank' && civ.era === 4 ? (effects?.tankMove ?? 0) : 0) +
    (id === 'horseman' ? (effects?.horseMove ?? 0) : 0)
  );
}

export function unitUpgrade(state: GameState, unit: Unit) {
  const current = UNITS_BY_ID[unit.typeId]!;
  const target = current.upgradesTo && UNITS_BY_ID[current.upgradesTo];
  if (!target) return;
  const civ = state.civs.find(c => c.id === unit.ownerCivId)!;
  if (target.unlockTech && !civ.unlockedTechs.includes(target.unlockTech)) return;

  const costGold = Math.ceil(((target.cost - current.cost) * 2 + 15) * (unit.isArmy ? 2.5 : 1));
  const tile = state.map.tiles[getTileIndex(unit.pos.x, unit.pos.y, state.map.width)]!;
  let reason = '';
  if (tile.ownerCivId !== civ.id) reason = 'Return to your territory';
  else if (unit.transportId || isCoastEmbarked(state, unit)) reason = 'Disembark first';
  else if (unit.resting) reason = 'Wake this unit first';
  else if (!unit.movesLeft) reason = 'Wait for movement to refresh';
  else if (unit.cargoUnitIds.length > (target.cargoCapacity ?? 0)) reason = 'Land excess cargo first';
  else {
    const missing = target.requiredResources.filter(id => availableResource(state, civ.id, id as ResourceId) < 1);
    if (missing.length) reason = 'Requires ' + missing.map(id => RESOURCES_BY_ID[id]!.name).join(', ');
    else if (civ.gold < costGold) reason = 'Need ' + (costGold - civ.gold) + ' more gold';
  }
  return { target, costGold, reason };
}

export function unitUpgradeRoster(state: GameState, civId: string) {
  return Object.values(state.units).flatMap(unit => {
    const upgrade = unit.ownerCivId === civId && unitUpgrade(state, unit);
    return upgrade ? [{unit, ...upgrade}] : [];
  }).sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || b.unit.veteranTier - a.unit.veteranTier || a.costGold - b.costGold);
}

export function isCoastEmbarked(state: GameState, unit: Unit): boolean {
  return !unit.transportId && UNITS_BY_ID[unit.typeId]?.domain === 'land' &&
    TERRAIN_BY_ID[state.map.tiles[getTileIndex(unit.pos.x, unit.pos.y, state.map.width)]!.terrain]!.domain === 'naval';
}

export function createUnit(id: string, civ: Civilization, typeId: string, pos: GridCoord, isArmy = false): Unit {
  const hp = isArmy ? HEALING.armyHp : HEALING.unitHp;
  return {
    id, ownerCivId: civ.id, typeId, pos: { x: pos.x, y: pos.y },
    hp, maxHp: hp, movesLeft: maxMoves(civ, typeId), isArmy,
    veteranTier: 0, winsCount: 0, fortified: false, cargoUnitIds: [],
  };
}
