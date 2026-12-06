import { TECHS_BY_ID, TERRAIN_BY_ID, UNITS_BY_ID, type UnitDef } from '@meridian/content';
import type { Civilization, GameState, Unit } from '@meridian/sim-core';

export function foundingSettler(state: GameState) {
  const human = state.civs.find(c => c.isHuman);
  if (!human || Object.values(state.cities).some(c => c.ownerCivId === human.id)) return;
  return Object.values(state.units).find(u => u.ownerCivId === human.id && UNITS_BY_ID[u.typeId]?.canFoundCity);
}

export function describeRefit(current: UnitDef, target: UnitDef, army: boolean) {
  const multiplier = army ? 3 : 1;
  return 'Attack ' + current.attack * multiplier + ' → ' + target.attack * multiplier +
    ' · Defense ' + current.defense * multiplier + ' → ' + target.defense * multiplier +
    (current.move !== target.move ? ' · Movement ' + current.move + ' → ' + target.move : '') +
    (current.sightBonus !== target.sightBonus ? ' · Extra sight ' + (current.sightBonus ?? 0) + ' → ' + (target.sightBonus ?? 0) : '') +
    ((current.cargoCapacity ?? 0) !== (target.cargoCapacity ?? 0)
      ? ' · Cargo ' + (current.cargoCapacity ?? 0) + ' → ' + (target.cargoCapacity ?? 0) + (target.cargoCapacity ? '' : ', cannot carry troops') : '') +
    (current.rangedShot && !target.rangedShot ? ' · Loses bow shot' : '');
}

export function oceanResearch(civ: Civilization) {
  const required = TERRAIN_BY_ID.ocean!.navalTech;
  if (!required || civ.unlockedTechs.includes(required)) return;
  const tech = TECHS_BY_ID[required]!;
  const missing = tech.prerequisites.filter(id => !civ.unlockedTechs.includes(id));
  return 'Research ' + [...missing.map(id => TECHS_BY_ID[id]!.name),tech.name].join(', then ') + ' for deep ocean travel';
}

export function unitStatus(unit: Unit) {
  if (unit.transportId) return 'Embarked';
  if (unit.resting) return 'Resting';
  if (unit.autoExplore) return 'Auto-exploring';
  if (unit.march) return 'Marching';
  if (unit.fortified) return 'Fortified';
  if (unit.skippedMoves) return 'Skipped this turn';
  return unit.movesLeft > 0 ? 'Ready' : 'Out of moves';
}

export function awaitsOrders(unit: Unit | undefined) {
  return !!unit && unitStatus(unit) === 'Ready';
}

export function nextReadyUnit(state: GameState, afterId: string | null, order = Object.keys(state.units)) {
  const player = state.civs[state.activeCivIndex];
  if (!player?.isHuman || state.winner) return;
  const start = afterId ? order.indexOf(afterId) + 1 : 0;
  for (let i = 0; i < order.length; i++) {
    const unit = state.units[order[(start + i) % order.length]!];
    if (unit?.ownerCivId === player.id && awaitsOrders(unit)) return unit;
  }
}
