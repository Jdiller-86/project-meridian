import { BUILDING_LIST, TECH_LIST } from '@meridian/content';
import type { SimEvent } from '../commands/types.js';
import type { Civilization, GameState } from '../state/types.js';

export const MODULES = BUILDING_LIST.filter((b) => b.kind === 'module').map((b) => b.id);
export const ECONOMIC_TARGET = 20_000;
export const CULTURAL_TARGET = 20;
export const ARRIVAL_TURNS = 5;

// The original capital stays on the map after capture. Only an unfounded
// civilization can survive without a city, while its founding settler lives.
export function isEliminated(state: GameState, civ: Civilization) {
  if (civ.templateId === 'barbarians' || Object.values(state.cities).some(city => city.ownerCivId === civ.id)) return false;
  return !!state.cities['city_' + civ.templateId + '_1'] ||
    !Object.values(state.units).some(unit => unit.ownerCivId === civ.id && unit.typeId === 'settler');
}

export function removeDefeatedForces(state: GameState, civ: Civilization) {
  for (const unit of Object.values(state.units)) {
    if (unit.ownerCivId === civ.id) delete state.units[unit.id];
  }
  for (const pair of Object.values(state.diplomacy)) {
    pair.deals = pair.deals.filter(deal => deal.seller !== civ.id && deal.buyer !== civ.id);
  }
}

export function victoryProgress(state: GameState, civ: Civilization) {
  const cities = Object.values(state.cities);
  const owned = cities.filter((c) => c.ownerCivId === civ.id);
  const rivals = state.civs.filter((c) => c.id !== civ.id && c.templateId !== 'barbarians');
  const capitals = rivals.filter(
    (r) => state.cities['city_' + r.templateId + '_1']?.ownerCivId === civ.id,
  );
  const awaitingCapital = rivals.some(r => !state.cities['city_' + r.templateId + '_1'] && !isEliminated(state, r));
  const lastStanding = rivals.every(r => isEliminated(state, r)) && !isEliminated(state, civ);
  return {
    domination: lastStanding ? 1 : Math.min(
      1,
      Math.max(
        awaitingCapital ? 0 : owned.length / Math.max(1, Math.ceil(cities.length * 0.75)),
        capitals.length / Math.max(1, rivals.length),
      ),
    ),
    tech: Math.max(
      (0.75 * civ.unlockedTechs.length) / TECH_LIST.length,
      MODULES.filter((id) => civ.spaceshipModules.includes(id)).length / MODULES.length,
    ),
    economic: Math.min(1, civ.gold / ECONOMIC_TARGET),
    cultural: Math.min(1, civ.culturalMilestones / CULTURAL_TARGET),
  };
}

export function canLaunch(civ: Civilization) {
  return (
    civ.arrivalTurn === undefined &&
    civ.unlockedTechs.includes('space_flight') &&
    MODULES.every((id) => civ.spaceshipModules.includes(id))
  );
}

export function checkVictory(state: GameState, civ: Civilization): SimEvent[] {
  if (state.winner || civ.templateId === 'barbarians' || isEliminated(state, civ)) return [];
  const progress = victoryProgress(state, civ);
  const owned = Object.values(state.cities).filter((c) => c.ownerCivId === civ.id);
  let victoryType: NonNullable<GameState['winner']>['victoryType'];
  if (progress.domination === 1) victoryType = 'domination';
  else if (civ.arrivalTurn !== undefined && state.turn >= civ.arrivalTurn) victoryType = 'tech';
  else if (
    progress.economic === 1 &&
    owned.some((c) => c.isCapital && c.wonders?.includes('world_bank'))
  )
    victoryType = 'economic';
  else if (progress.cultural === 1 && owned.some((c) => c.wonders?.includes('united_nations')))
    victoryType = 'cultural';
  else return [];
  state.victoryTurn = state.turn;
  state.winner = { civId: civ.id, victoryType };
  return [{ type: 'VICTORY', ...state.winner }];
}
