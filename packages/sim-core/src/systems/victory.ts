import { chebyshevDistance } from '../grid/iso.js';
import { caravanService } from './caravans.js';
import { pairKey } from './diplomacy.js';
import { branchesRequired, hasWorldBank, openBranchCount, standingBreakdown, standingTarget } from './standing.js';
import { hasBit } from './visibility.js';
import { BALANCE, scenarioById, UNITS_BY_ID, BUILDING_LIST, TECH_LIST, VICTORY_STAGES, type VictoryPath } from '@meridian/content';
import type { SimEvent } from '../commands/types.js';
import type { CampaignSample, Civilization, GameState } from '../state/types.js';

export const MODULES = BUILDING_LIST.filter((b) => b.kind === 'module').map((b) => b.id);
export const CULTURAL_TARGET = BALANCE.culture.milestoneTarget;
export const ARRIVAL_TURNS = BALANCE.research.spaceshipFlightTurns;

// The original capital stays on the map after capture. Only an unfounded
// civilization can survive without a city, while its founding settler lives.
export function isEliminated(state: GameState, civ: Civilization) {
  if (civ.templateId === 'barbarians' || Object.values(state.cities).some(city => city.ownerCivId === civ.id)) return false;
  return !!state.cities['city_' + civ.templateId + '_1'] ||
    !Object.values(state.units).some(unit => unit.ownerCivId === civ.id && UNITS_BY_ID[unit.typeId]?.canFoundCity);
}

/**
 * Keep exactly one capital per civilization. The original capital always
 * reclaims the palace; otherwise the largest remaining city inherits it, as
 * the palace moves in Civilization when a capital falls.
 */
export function ensureCapital(state: GameState, civId: string): SimEvent[] {
  const civ = state.civs.find(c => c.id === civId);
  if (!civ || civ.templateId === 'barbarians') return [];
  const owned = Object.values(state.cities).filter(c => c.ownerCivId === civId);
  if (!owned.length) return [];
  const original = owned.find(c => c.id === 'city_' + civ.templateId + '_1');
  const current = owned.filter(c => c.isCapital);
  const chosen = original ?? (current.length ? current.sort((a, b) => a.id.localeCompare(b.id))[0]! :
    [...owned].sort((a, b) => b.population - a.population || b.cultureTotal - a.cultureTotal || a.id.localeCompare(b.id))[0]!);
  for (const city of owned) city.isCapital = city === chosen;
  return current.length === 1 && current[0] === chosen ? [] : [{ type: 'CAPITAL_MOVED', civId, cityId: chosen.id }];
}

export function removeDefeatedForces(state: GameState, civ: Civilization) {
  for (const unit of Object.values(state.units)) {
    if (unit.ownerCivId === civ.id) delete state.units[unit.id];
  }
  for (const [key, pair] of Object.entries(state.diplomacy)) {
    pair.deals = pair.deals.filter(deal => deal.seller !== civ.id && deal.buyer !== civ.id);
    if (pair.branches) {
      if (key.split('/').includes(civ.id)) delete pair.branches;
      else delete pair.branches[civ.id];
      if (pair.branches && Object.keys(pair.branches).length === 0) delete pair.branches;
    }
  }
}

// Original-capital identity is shared by the victory check, AI path scoring and
// the UI. A living rival whose capital has not been founded still counts; an
// eliminated civ with no capital does not.
export function originalCapitalIds(state: GameState): string[] {
  return state.civs
    .filter(r => r.templateId !== 'barbarians')
    .map(r => ({ civ: r, id: 'city_' + r.templateId + '_1' }))
    .filter(({ civ: r, id }) => state.cities[id] || !isEliminated(state, r))
    .map(({ id }) => id);
}

/** Original capitals a domination victory needs: every one, or all but `sparedCapitals` in a game of `spareFromCourts` or more courts. */
export function capitalsRequired(total: number) {
  return Math.max(1, total >= BALANCE.conquest.spareFromCourts ? total - BALANCE.conquest.sparedCapitals : total);
}

export function victoryProgress(state: GameState, civ: Civilization) {
  const cities = Object.values(state.cities);
  const held = cities.filter(c => c.ownerCivId === civ.id).length;
  // Domination is about the original capitals, not every ordinary town. Use
  // stable capital ids so a captured capital still counts even when its
  // isCapital flag moves to the captor's own capital. An opening settler still
  // represents a rival whose first city has yet to be founded.
  const originalCapitals = originalCapitalIds(state);
  const ownCapitalId = 'city_' + civ.templateId + '_1';
  const unsettled = originalCapitals.filter(id => id !== ownCapitalId && !state.cities[id]).length;
  const heldCapitals = originalCapitals.filter(id => state.cities[id]?.ownerCivId === civ.id).length;
  return {
    domination: held / Math.max(1, cities.length + unsettled),
    capitalShare: heldCapitals / Math.max(1, originalCapitals.length),
    /** Progress toward the capitals domination requires; 1 is a domination victory. */
    capitalGoal: Math.min(1, heldCapitals / capitalsRequired(originalCapitals.length)),
    tech: Math.max(
      (0.75 * civ.unlockedTechs.length) / TECH_LIST.length,
      MODULES.filter((id) => civ.spaceshipModules.includes(id)).length / MODULES.length,
    ),
    economic: (() => {
      const standingShare = Math.min(1, (civ.economicStanding ?? 0) / standingTarget(state));
      if (!hasWorldBank(state, civ.id)) return 0.6 * standingShare;
      const needed = branchesRequired(state, civ.id);
      const branchShare = Math.min(1, openBranchCount(state, civ.id) / needed);
      return 0.7 + 0.3 * branchShare;
    })(),
    cultural: Math.min(1, civ.culturalMilestones / CULTURAL_TARGET),
  };
}

export function victoryStageReport(state: GameState, civ: Civilization) {
  const owned = Object.values(state.cities).filter(city => city.ownerCivId === civ.id);
  const knows = (id: string) => Number(civ.unlockedTechs.includes(id));
  const ownCapitalId = 'city_' + civ.templateId + '_1';
  const enemyCapitals = new Set(originalCapitalIds(state).filter(id => id !== ownCapitalId));
  const values = {
    cities: owned.length,
    foreignCapital: Number(owned.some(city => enemyCapitals.has(city.id))),
    cityShare: Math.floor(100 * victoryProgress(state, civ).domination),
    writing: knows('writing'), university: knows('university'), rocketry: knows('rocketry'), banking: knows('banking'),
    apollo: Number(owned.some(c => c.wonders?.includes('apollo_program')) || civ.spaceshipModules.length > 0),
    modules: civ.spaceshipModules.length,
    tradeRoute: Number(owned.some(c => (c.tradeRoutes?.length ?? 0) > 0)),
    standingPercent: Math.floor(100 * (civ.economicStanding ?? 0) / standingTarget(state)),
    industrialCity: standingBreakdown(state, civ.id).industrialCityCount,
    worldBank: Number(hasWorldBank(state, civ.id)),
    branch: openBranchCount(state, civ.id),
    cityCulture: owned.reduce((highest, city) => Math.max(highest, city.cultureTotal), 0),
    milestones: civ.culturalMilestones,
    democracy: Number(knows('democracy') || owned.some(c => c.wonders?.includes('united_nations'))),
  };
  const stagesFor = (path: VictoryPath) => VICTORY_STAGES[path].map(stage => ({
    ...stage, value: values[stage.metric], earned: !!civ.victoryStages?.includes(stage.id),
  }));
  return {domination: stagesFor('domination'), tech: stagesFor('tech'), economic: stagesFor('economic'), cultural: stagesFor('cultural')};
}

export function scenarioProgress(state: GameState) {
  const scenario = state.scenarioId && scenarioById(state.scenarioId);
  if (!scenario) return [];
  const player = state.civs.find(c => c.isHuman)!;
  const held = (id: string) => state.cities[id]?.ownerCivId === player.id ? state.cities[id] : undefined;
  const owned = Object.values(state.cities).filter(c => c.ownerCivId === player.id);
  const capital = held('city_' + scenario.player + '_1');
  const routeTo = (id:string) => capital?.tradeRoutes?.find(r => r.destinationId === id);
  return scenario.goals.map(goal => {
    let value: number;
    switch (goal.metric) {
      case 'temples': value = owned.filter(c => c.buildings.includes('temple')).length; break;
      case 'culture': value = Math.max(0,...owned.map(c => c.cultureTotal)); break;
      case 'camp': {
        const site = scenario.setup!.camp!;
        value = Number(!state.map.tiles[site.y*state.map.width+site.x]!.hasBarbarianCamp);
        break;
      }
      case 'horseArmy': value = Number(Object.values(state.units).some(u => u.ownerCivId === player.id && u.isArmy && u.typeId === 'horseman')); break;
      case 'foreignRoute': value = Number(!!routeTo('city_' + scenario.rival + '_1') && state.cities['city_' + scenario.rival + '_1']?.ownerCivId === state.civs[1]!.id); break;
      case 'friendship': {
        const pair = state.diplomacy[pairKey(player.id,state.civs[1]!.id)];
        value = Number(pair?.status === 'alliance' || (pair?.friendshipUntil ?? 0) > state.turn);
        break;
      }
      case 'spy': value = Number(state.scenarioDispatch === true); break;
      case 'courthouse': value = Number(!!capital?.buildings.includes('courthouse')); break;
      case 'reserve': value = player.gold; break;
      case 'fair': value = Number(state.scenarioFair === true); break;
      case 'domesticRoute':
      case 'freight': {
        const destination = 'city_' + scenario.player + '_scenario';
        const route = held(destination) && routeTo(destination);
        value = Number(!!route && (goal.metric === 'domesticRoute' || caravanService(state,player.id,route.path).train));
        break;
      }
      case 'modules': value = new Set(player.spaceshipModules).size; break;
      case 'apolloHome': value = Number(!!capital?.wonders?.includes('apollo_program')); break;
      case 'granary': value = Number(!!held('city_egypt_1')?.buildings.includes('granary')); break;
      case 'population': value = held('city_egypt_1')?.population ?? 0; break;
      case 'water': value = state.map.tiles.filter((t,i) => (t.terrain === 'ocean' || t.terrain === 'coast') && hasBit(player.exploredBitset,i)).length; break;
      case 'ocean': value = Number(Object.values(state.units).some(u => u.ownerCivId === player.id && UNITS_BY_ID[u.typeId]?.domain === 'naval' &&
        state.map.tiles[u.pos.y*state.map.width+u.pos.x]?.terrain === 'ocean')); break;
      case 'outpost': {
        const athens = state.cities.city_greece_1;
        value = Number(!!athens && Object.values(state.cities).some(city => city.ownerCivId === player.id &&
          city.id.startsWith('city_rome_') && city.id !== 'city_rome_1' && chebyshevDistance(city.pos,athens.pos,state.map.width) <= 4));
        break;
      }
      case 'rome': value = Number(!!held('city_rome_1')); break;
      case 'athens': value = Number(!!held('city_greece_1')); break;
    }
    return {label:goal.label, value, target:goal.target, done:value >= goal.target};
  });
}

export function recordVictoryStages(state: GameState, civ: Civilization): SimEvent[] {
  if (state.scenarioId || civ.templateId === 'barbarians' || isEliminated(state, civ)) return [];
  const report = victoryStageReport(state, civ);
  const stages = state.conquestOnly ? report.domination : Object.values(report).flat();
  const stageIds = stages.filter(s => !s.earned && s.value >= s.target).map(s => s.id);
  if (!stageIds.length) return [];
  civ.victoryStages = [...(civ.victoryStages ?? []), ...stageIds];
  // Each stage pays a small one-time reward (victoryStages.json) so progress is felt, not just tracked.
  let gold = 0, science = 0;
  for (const stage of stages) if (stageIds.includes(stage.id)) { gold += stage.reward?.gold ?? 0; science += stage.reward?.science ?? 0; }
  civ.gold += gold;
  civ.techProgress += science;
  return [{type: 'VICTORY_STAGES_EARNED', civId: civ.id, stageIds, ...((gold || science) && {reward: {gold, science}})}];
}

export function canContinueConquest(state: GameState) {
  if (!state.winner || state.scenarioId || state.sharedSeats) return false;
  const player = state.civs.find(c => c.isHuman);
  return !!player && !isEliminated(state, player) &&
    state.civs.every(c => c.templateId === 'barbarians' || victoryProgress(state, c).domination < 1);
}

export function ownsOriginalCapital(state: GameState, civ: Civilization) {
  return state.cities['city_' + civ.templateId + '_1']?.ownerCivId === civ.id;
}

export function spaceshipLaunchBlock(state: GameState, civ: Civilization): string | undefined {
  if (state.conquestOnly) return 'Conquest-only campaigns disable spaceship launch';
  if (civ.arrivalTurn !== undefined) return 'Your spaceship is already in flight';
  if (!civ.unlockedTechs.includes('space_flight')) return 'Research Space Flight first';
  if (!MODULES.every(id => civ.spaceshipModules.includes(id))) return 'Finish all four modules first';
  if (!ownsOriginalCapital(state, civ)) return 'Recover your original capital to launch the spaceship';
}

export function canLaunch(state: GameState, civ: Civilization) {
  return spaceshipLaunchBlock(state, civ) === undefined;
}

export function checkVictory(state: GameState, civ: Civilization): SimEvent[] {
  if (state.winner || civ.templateId === 'barbarians' || isEliminated(state, civ)) return [];
  const progress = victoryProgress(state, civ);
  const owned = Object.values(state.cities).filter((c) => c.ownerCivId === civ.id);
  let victoryType: NonNullable<GameState['winner']>['victoryType'];
  if (state.scenarioId) {
    if (!civ.isHuman || !scenarioProgress(state).every(goal => goal.done)) return [];
    victoryType = 'scenario';
  } else if (progress.domination === 1) victoryType = 'domination';
  else if (state.conquestOnly) return [];
  else if (progress.capitalGoal === 1) victoryType = 'domination';
  else if (civ.arrivalTurn !== undefined && state.turn >= civ.arrivalTurn && ownsOriginalCapital(state, civ)) victoryType = 'tech';
  else if (
    hasWorldBank(state, civ.id) &&
    openBranchCount(state, civ.id) >= branchesRequired(state, civ.id)
  )
    victoryType = 'economic';
  else if (
    progress.cultural === 1 &&
    owned.some((c) => c.wonders?.includes('united_nations')) &&
    (BALANCE.culture.assemblyTurns === 0 || (civ.unAssemblyTurn !== undefined && state.turn >= civ.unAssemblyTurn))
  )
    victoryType = 'cultural';
  else return [];
  state.victoryTurn = state.turn;
  state.winner = { civId: civ.id, victoryType };
  return [{ type: 'VICTORY', ...state.winner }];
}

export function sampleCampaign(state: GameState): CampaignSample {
  const nations: CampaignSample['nations'] = {};
  for (const civ of state.civs) {
    if (civ.templateId !== 'barbarians') nations[civ.id] = {
      cities: 0, population: 0, gold: civ.gold, discoveries: civ.unlockedTechs.length,
    };
  }
  for (const city of Object.values(state.cities)) {
    const nation = nations[city.ownerCivId];
    if (nation) { nation.cities++; nation.population += city.population; }
  }
  return {turn:state.turn, nations};
}
