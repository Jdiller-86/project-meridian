import { BALANCE, BUILDINGS_BY_ID, CIVS_BY_ID, RESOURCES_BY_ID, TECHS_BY_ID, TECH_LIST, TERRAIN_BY_ID, type VictoryPath } from '@meridian/content';
import { chebyshevDistance, getNeighbors8 } from '../grid/iso.js';
import { knownPower, temperament } from './warPlanning.js';
import type { Civilization, GameState } from '../state/types.js';
import { computeCityYields, computeEmpireIncome, getProductionItemCost, greatPersonThreshold, researchCost, workshopTurns } from '../systems/economy.js';
import { culturalObjective } from './operations.js';
import { knowsCity } from '../systems/visibility.js';
import { atWar, civPower, relation } from '../systems/diplomacy.js';
import { ARRIVAL_TURNS, CULTURAL_TARGET, ECONOMIC_TARGET, economicWorth, MODULES, isEliminated, ownsOriginalCapital, victoryProgress } from '../systems/victory.js';

const PATH_ORDER: VictoryPath[] = ['domination', 'tech', 'cultural', 'economic'];

/**
 * Pick the victory the AI is best placed to finish right now.
 *
 * Style is an affinity, not the decision. The score combines how close the civ
 * already is, what it has already invested, and whether the current board
 * supports that path: military superiority for conquest, science and culture
 * buildings for the slow paths, gold and trade for the bank, and active wars
 * as a penalty for the paths that need peace and construction.
 */
export function victoryPathScores(state: GameState, civ: Civilization): Record<VictoryPath, number> {
  const owned = Object.values(state.cities).filter((city) => city.ownerCivId === civ.id);
  const progress = victoryProgress(state, civ);
  const style = CIVS_BY_ID[civ.templateId]?.personality.style;
  const rivals = state.civs.filter(
    (rival) => rival.id !== civ.id && rival.templateId !== 'barbarians' && !isEliminated(state, rival),
  );

  const countBuildings = (ids: string[]) =>
    owned.reduce((count, city) => count + ids.filter((id) => city.buildings.includes(id)).length, 0);
  const scienceBuildings = countBuildings(['library', 'university', 'research_lab']);
  const cultureBuildings = countBuildings(['temple', 'library', 'broadcast_tower']);
  const economyBuildings = countBuildings(['market', 'bank', 'harbor']);

  const contacts = rivals.filter(r => relation(state, civ.id, r.id).met);
  const ownMilitary = civPower(state, civ.id);
  const rivalMilitary = Math.max(1, ...contacts.map(r => knownPower(state, civ, r)));
  const militaryRatio = contacts.length ? ownMilitary / rivalMilitary : 1;
  const wars = rivals.filter((rival) => atWar(state, civ.id, rival.id)).length;
  const rivalBest = Math.max(
    0,
    ...contacts.map((rival) => Math.max(...Object.values(victoryProgress(state, rival)))),
  );

  const hasSpaceFlight = civ.unlockedTechs.includes('space_flight');
  const hasApollo = owned.some((city) => city.wonders?.includes('apollo_program'));
  const hasUnitedNations = owned.some((city) => city.wonders?.includes('united_nations'));
  const hasEconomics = civ.unlockedTechs.includes('economics');
  const modules = civ.spaceshipModules.length;

  const techCloseness = Math.min(
    1,
    (modules / 4) * 0.8 +
      (hasSpaceFlight ? 0.35 : 0) +
      (hasApollo ? 0.15 : 0) +
      Math.min(0.2, (civ.unlockedTechs.length / TECH_LIST.length) * 0.2),
  );
  const cultureCloseness = Math.min(
    1,
    civ.culturalMilestones / CULTURAL_TARGET +
      (hasUnitedNations ? 0.15 : 0) +
      Math.min(0.05, cultureBuildings * 0.01),
  );
  const economicCloseness = Math.min(
    1,
    (economicWorth(civ) / ECONOMIC_TARGET) * 0.85 +
      (hasEconomics ? 0.1 : 0) +
      Math.min(0.05, economyBuildings * 0.01),
  );
  const dominationCloseness = Math.min(
    1,
    progress.capitalGoal +
      (militaryRatio > 1 ? Math.min(0.12, (militaryRatio - 1) * 0.08) : 0) +
      (wars > 0 && militaryRatio >= 1 ? 0.03 : 0),
  );

  // A conqueror that has taken at most one foreign capital by the industrial era has stalled:
  // its temperament no longer holds it to conquest, so its other strengths can choose a path.
  const stalledConquest = civ.era >= BALANCE.plans.stalledConquestEra &&
    progress.capitalShare * 100 < BALANCE.plans.stalledConquestCapitalShare;
  const styleBonus = {
    domination: style === 'Aggressive' && !stalledConquest ? 0.16 : 0,
    tech: style === 'Scholar' ? 0.16 : 0,
    cultural: style === 'Builder' ? 0.16 : 0,
    economic: style === 'Maritime' || style === 'Expansionist' ? 0.16 : 0,
  };
  const infrastructureBonus = {
    domination: 0,
    tech: Math.min(0.12, scienceBuildings * 0.02),
    cultural: Math.min(0.12, cultureBuildings * 0.02),
    economic: Math.min(0.12, economyBuildings * 0.02),
  };

  const score: Record<VictoryPath, number> = {
    domination: dominationCloseness + styleBonus.domination + infrastructureBonus.domination,
    tech: techCloseness + styleBonus.tech + infrastructureBonus.tech,
    cultural: cultureCloseness + styleBonus.cultural + infrastructureBonus.cultural,
    economic: economicCloseness + styleBonus.economic + infrastructureBonus.economic,
  };

  // Current conditions: war favors a civ that is already stronger, while the
  // builder paths lose ground when production and trade are under attack.
  if (wars > 0) {
    score.domination += militaryRatio >= 1 ? 0.04 : -0.06;
    score.tech -= 0.02;
    score.cultural -= 0.03;
    score.economic -= 0.04;
  }
  // One city is still a viable conquest start in the early eras, but a late
  // single-city empire should not keep pouring production into an army.
  if (owned.length === 1 && civ.era >= 3) score.domination -= 0.12;
  if (militaryRatio < 0.8) score.domination -= 0.08;

  // A rival near a win changes the race: a strong military can still deny it,
  // while the other paths must be close enough to finish first.
  if (rivalBest >= 0.7) {
    if (militaryRatio >= 1.1) score.domination += 0.04;
    const bestBuilder = Math.max(score.tech, score.cultural, score.economic);
    if (bestBuilder >= 0.7) {
      score.tech += score.tech === bestBuilder ? 0.03 : 0;
      score.cultural += score.cultural === bestBuilder ? 0.03 : 0;
      score.economic += score.economic === bestBuilder ? 0.03 : 0;
    }
  }

  // Do not abandon a nearly finished engine. These are not hard locks; they
  // are enough lift that only a genuinely closer alternative wins.
  if (modules >= 2) score.tech += modules >= 3 ? 0.2 : 0.1;
  if (hasUnitedNations && civ.culturalMilestones >= CULTURAL_TARGET - 4) score.cultural += 0.15;
  if (hasEconomics && economicWorth(civ) >= ECONOMIC_TARGET * 0.9) score.economic += 0.15;
  if (progress.capitalGoal >= 0.75) score.domination += 0.1;
  if (civ.arrivalTurn !== undefined) score.tech += 0.5;
  if (hasSpaceFlight && hasApollo && modules === 0) score.tech += 0.15;

  // This match's temperament and the land the civ actually holds.
  const mood = temperament(state, civ);
  const terrain = environment(state, civ);
  for (const path of PATH_ORDER) score[path] += mood.paths[path] + terrain[path];

  const recovery = culturalObjective(state, civ);
  if (recovery && !recovery.recoverable) score.cultural = -Infinity;
  return score;
}

/**
 * How the map shapes ambitions. An isolated civ has no one to conquer cheaply;
 * a crowded one must fight for room. Strategic resources arm a war, luxuries
 * and coastline feed culture and trade.
 */
export function environment(state: GameState, civ: Civilization): Record<VictoryPath, number> {
  const owned = Object.values(state.cities).filter(c => c.ownerCivId === civ.id);
  const lean = { domination: 0, tech: 0, cultural: 0, economic: 0 };
  if (!owned.length) return lean;
  const { width, height, tiles } = state.map;
  const foreign = Object.values(state.cities).filter(c => c.ownerCivId !== civ.id &&
    relation(state, civ.id, c.ownerCivId).met && knowsCity(civ, c, width));
  const neighbours = foreign.filter(c => owned.some(o => chebyshevDistance(o.pos, c.pos, width) <= 7)).length;
  if (neighbours === 0) {
    lean.domination -= 0.08;
    lean.tech += 0.03;
    lean.economic += 0.02;
  } else if (neighbours >= 3) lean.domination += 0.06;
  const holdings = civ.resources ?? {};
  const strategic = Object.keys(holdings).filter(id => RESOURCES_BY_ID[id]?.category === 'strategic' && (holdings as Record<string, number>)[id]! > 0).length;
  const luxuries = Object.keys(holdings).filter(id => RESOURCES_BY_ID[id]?.category === 'luxury' && (holdings as Record<string, number>)[id]! > 0).length;
  lean.domination += Math.min(0.06, strategic * 0.02);
  lean.cultural += Math.min(0.04, luxuries * 0.01);
  lean.economic += Math.min(0.03, luxuries * 0.01);
  const coastal = owned.filter(c => getNeighbors8(c.pos, width, height).some(n =>
    TERRAIN_BY_ID[tiles[n.y * width + n.x]!.terrain]?.domain === 'naval')).length;
  if (coastal / owned.length > 0.5) lean.economic += 0.04;
  return lean;
}

/** Compare finishing dates only when two peaceful victories are already within reach.
 * Earlier openings still use the leader’s personality, holdings and commitment. */
function closingRace(state: GameState, civ: Civilization): VictoryPath | undefined {
  if (civ.arrivalTurn !== undefined) return 'tech';
  if (Number(civ.spaceshipModules.length >= MODULES.length - 1) + Number(economicWorth(civ) >= ECONOMIC_TARGET * .9) +
      Number(civ.culturalMilestones >= CULTURAL_TARGET - 3) < 2) return;
  const cities = Object.values(state.cities).filter(c => c.ownerCivId === civ.id);
  const capital = cities.find(c => c.isCapital);
  const missing = MODULES.filter(id => !civ.spaceshipModules.includes(id));
  const ship = missing.length <= 1 && ownsOriginalCapital(state,civ) &&
    (!missing.length || cities.some(c => c.wonders?.includes('apollo_program')));
  const bank = !!capital && economicWorth(civ) >= ECONOMIC_TARGET * 0.9;
  const culture = civ.culturalMilestones >= CULTURAL_TARGET - 3 && cities.some(c => c.wonders?.includes('united_nations'));
  if (Number(ship) + Number(bank) + Number(culture) < 2) return;

  const yields = cities.map(c => computeCityYields(state,c));
  const income = computeEmpireIncome(state,civ,yields);
  const duration = (remaining:number, rate:number) => remaining <= 0 ? 0 : rate > 0 ? Math.ceil(remaining / rate) : Infinity;
  const research = (id:string) => {
    const needed = new Set<string>();
    function visit(id:string) {
      if (civ.unlockedTechs.includes(id) || needed.has(id)) return;
      needed.add(id);
      TECHS_BY_ID[id]!.prerequisites.forEach(visit);
    }
    visit(id);
    const cost = [...needed].reduce((sum,t) => sum + researchCost(civ,TECHS_BY_ID[t]!,state),0);
    return Math.max(needed.size,duration(cost - civ.techProgress,income.science));
  };
  const races: {path:VictoryPath; turns:number}[] = [];
  if (bank && capital) {
    const funds = duration(ECONOMIC_TARGET - economicWorth(civ),income.gold);
    const bankSteps = BUILDINGS_BY_ID.world_bank!.cost - (capital.bankTurns ?? 0);
    races.push({path:'economic',turns:Math.max(funds,research('economics')) + bankSteps});
  }
  if (culture) {
    const remaining = Math.max(0,CULTURAL_TARGET - civ.culturalMilestones);
    let cost = 0;
    for (let i=0; i<remaining; i++) cost += greatPersonThreshold(civ,i);
    races.push({path:'cultural',turns:duration(cost - (civ.greatPersonCulture ?? 0),yields.reduce((sum,y) => sum + y.culture,0))});
  }
  if (ship) {
    let assembly = 0;
    const part = missing[0];
    if (part) {
      const project = {kind:'wonder' as const,id:part};
      const queued = cities.find(c => c.productionQueue.some(item => item.id === part));
      if (queued) assembly = workshopTurns(state,queued,civ,queued.productionQueue.slice(0,queued.productionQueue.findIndex(item => item.id === part)+1));
      else {
        const ready = research(BUILDINGS_BY_ID[part]!.unlockTech!);
        const cost = getProductionItemCost('wonder',part,civ);
        assembly = Math.min(...cities.map((city,i) => {
          const queue = city.productionQueue;
          const free = workshopTurns(state,city,civ,queue);
          return Math.max(ready,free) + Math.max(1,duration(cost - (queue.length ? 0 : city.productionProgress),yields[i]!.prod));
        }));
      }
    }
    races.push({path:'tech',turns:Math.max(assembly,research('space_flight')) + ARRIVAL_TURNS});
  }
  const shortest = Math.min(...races.map(r => r.turns));
  if (!Number.isFinite(shortest)) return;
  return races.find(r => r.path === civ.aiVictoryPath && r.turns <= shortest + 1)?.path ??
    races.find(r => r.turns === shortest)?.path;
}

/**
 * Choose a path from the current scores, but keep the committed path while it
 * remains within 0.12 of the leader. This is the difference between a dynamic
 * plan and a plan that changes its mind every turn: a real alternative has to
 * be clearly better before the AI abandons work it has already done.
 */
export function chooseVictoryPath(state: GameState, civ: Civilization): VictoryPath {
  if (state.conquestOnly) return 'domination';
  const scores = victoryPathScores(state, civ);
  const leader = PATH_ORDER.reduce(
    (best, path) => (scores[path] > scores[best] ? path : best),
    PATH_ORDER[0]!,
  );
  // Preserve a credible conquest finish. Otherwise compare actual remaining work where two endgames overlap.
  if (leader !== 'domination') {
    const finish = closingRace(state,civ);
    if (finish) return finish;
  }
  const committed = civ.aiVictoryPath;
  if (committed && scores[committed] >= scores[leader] - 0.12) return committed;
  return leader;
}

/** The next research target on the chosen path, not a generic tech list. */
export function victoryTechGoal(path: VictoryPath, civ: Civilization): string {
  const has = (id: string) => civ.unlockedTechs.includes(id);
  switch (path) {
    case 'tech':
      // Invest in science output first, then build Apollo while researching the final technologies.
      if (!has('university')) return 'university';
      if (!has('rocketry')) return 'rocketry';
      return 'space_flight';
    case 'cultural':
      if (!has('democracy')) return 'democracy';
      if (!has('radio')) return 'radio';
      return 'democracy';
    case 'economic':
      if (!has('currency')) return 'currency';
      if (!has('banking')) return 'banking';
      if (!has('economics')) return 'economics';
      if (!has('industrialization')) return 'industrialization';
      if (!has('railroads')) return 'railroads';
      return 'economics';
    case 'domination':
      if (!has('bronze_working')) return 'bronze_working';
      if (!has('iron_working')) return 'iron_working';
      if (!has('mathematics')) return 'mathematics';
      if (!has('horseback_riding')) return 'horseback_riding';
      if (!has('chivalry')) return 'chivalry';
      if (!has('gunpowder')) return 'gunpowder';
      if (!has('rifling')) return 'rifling';
      if (!has('combustion')) return 'combustion';
      if (!has('mass_production')) return 'mass_production';
      return 'combustion';
  }
}
