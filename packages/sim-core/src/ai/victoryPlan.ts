import { BALANCE, BUILDINGS_BY_ID, CIVS_BY_ID, RESOURCES_BY_ID, TECHS_BY_ID, TECH_LIST, TERRAIN_BY_ID, type VictoryPath } from '@meridian/content';
import { chebyshevDistance, getNeighbors8 } from '../grid/iso.js';
import { knownPower, temperament } from './warPlanning.js';
import type { Civilization, GameState } from '../state/types.js';
import { computeCityYields, computeEmpireIncome, getProductionItemCost, greatPersonThreshold, researchCost, workshopTurns } from '../systems/economy.js';
import { culturalObjective } from './operations.js';
import { knowsCity } from '../systems/visibility.js';
import { atWar, civPower, hasCourtIntel, relation } from '../systems/diplomacy.js';
import { ARRIVAL_TURNS, CULTURAL_TARGET, capitalsRequired, MODULES, isEliminated, originalCapitalIds, ownsOriginalCapital, victoryProgress } from '../systems/victory.js';
import { branchPrice, branchesRequired, branchState, economicClock, economicStandingRate, hasWorldBank, livingRivals, openBranchCount, standingTarget } from '../systems/standing.js';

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
    progress.economic * 0.85 +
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
  if (hasWorldBank(state, civ.id) || (hasEconomics && (civ.economicStanding ?? 0) >= standingTarget(state) * 0.9)) score.economic += 0.15;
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
  const econNear = hasWorldBank(state, civ.id) || (civ.economicStanding ?? 0) >= standingTarget(state) * 0.9;
  if (Number(civ.spaceshipModules.length >= MODULES.length - 1) + Number(econNear) +
      Number(civ.culturalMilestones >= CULTURAL_TARGET - 3) < 2) return;
  const cities = Object.values(state.cities).filter(c => c.ownerCivId === civ.id);
  const capital = cities.find(c => c.isCapital);
  const missing = MODULES.filter(id => !civ.spaceshipModules.includes(id));
  const ship = missing.length <= 1 && ownsOriginalCapital(state,civ) &&
    (!missing.length || cities.some(c => c.wonders?.includes('apollo_program')));
  const bank = !!capital && econNear;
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
    const rate = Math.max(1, economicStandingRate(state, civ.id));
    const standingTurns = duration(standingTarget(state) - (civ.economicStanding ?? 0), rate);
    const capProd = Math.max(1, computeCityYields(state, capital).prod);
    const charterTurns = hasWorldBank(state, civ.id) ? 0 : duration(getProductionItemCost('wonder', 'world_bank', civ) - (capital.productionQueue[0]?.id === 'world_bank' ? capital.productionProgress : 0), capProd);
    const needed = branchesRequired(state, civ.id);
    const remainingBranches = Math.max(0, needed - openBranchCount(state, civ.id));
    const branchTurns = remainingBranches > 0 ? BALANCE.branch.openTurns + Math.ceil((remainingBranches * BALANCE.branch.baseGold - civ.gold) / Math.max(1, income.gold)) : 0;
    races.push({path:'economic',turns:Math.max(standingTurns, research('economics')) + charterTurns + Math.max(0, branchTurns)});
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
  if (civ.aiPolicy === 'legacy') return legacyVictoryPath(state, civ);
  return adaptiveVictoryPath(state, civ);
}

const NATURAL_PATH: Record<string, VictoryPath> = {
  Aggressive: 'domination', Scholar: 'tech', Builder: 'cultural', Maritime: 'economic', Expansionist: 'economic',
};

/** Longest horizon a projection looks ahead; anything later is out of reach for now. */
const HORIZON = 400;

/**
 * Turns until `remaining` is gathered from `rate`, as a player expects: the economy keeps
 * growing at the measured pace for its era rather than staying at today's output.
 */
function turnsToGather(remaining: number, rate: number, era: number): number {
  if (remaining <= 0) return 0;
  if (rate <= 0) return Infinity;
  const growth = 1 + (BALANCE.plans.yieldGrowthPercent[Math.min(3, Math.max(0, era - 1))] ?? 0) / 100;
  let gathered = 0, turns = 0;
  while (gathered < remaining && turns < HORIZON) { gathered += rate * growth ** turns; turns++; }
  return gathered >= remaining ? turns : Infinity;
}

/** Turns to research `goal` and every missing prerequisite at the current, growing science rate. */
function researchTurns(state: GameState, civ: Civilization, goal: string, science: number): number {
  const needed = new Set<string>();
  const visit = (id: string) => {
    if (civ.unlockedTechs.includes(id) || needed.has(id)) return;
    needed.add(id);
    TECHS_BY_ID[id]!.prerequisites.forEach(visit);
  };
  visit(goal);
  if (!needed.size) return 0;
  const cost = [...needed].reduce((sum, t) => sum + researchCost(civ, TECHS_BY_ID[t]!, state), 0) - civ.techProgress;
  return Math.max(needed.size, turnsToGather(cost, science, civ.era));
}

/**
 * Extra yield per turn a court committed to a path can draw from city programs (festivals,
 * symposia, trade fairs) in every city with the venue, limited by each city's workshop time.
 */
function programRate(cities: GameState['cities'][string][], prods: number[], civ: Civilization, yieldType: 'science' | 'gold' | 'culture'): number {
  const program = Object.values(BUILDINGS_BY_ID).find(b => b.program?.yield === yieldType);
  if (!program?.program || (program.unlockTech && !civ.unlockedTechs.includes(program.unlockTech))) return 0;
  const cost = getProductionItemCost('project', program.id, civ);
  return cities.reduce((sum, city, i) => !city.buildings.includes(program.program!.venue) || !(prods[i]! > 0) ? sum
    : sum + program.program!.amount / Math.max(program.program!.cooldownTurns, Math.ceil(cost / prods[i]!)), 0);
}

/**
 * Turns until `missing` milestones arrive from great people (growing culture), from wonders the
 * court can build (one every `wonderTurns`, up to `wonders`), and from other sources at `otherPace`.
 */
function milestoneTurns(civ: Civilization, missing: number, culture: number, otherPace: number, wonders = 0, wonderTurns = Infinity): number {
  if (missing <= 0) return 0;
  if (culture <= 0 && otherPace <= 0) return Infinity;
  const growth = 1 + (BALANCE.plans.yieldGrowthPercent[Math.min(3, Math.max(0, civ.era - 1))] ?? 0) / 100;
  let pool = civ.greatPersonCulture ?? 0, earned = 0, other = 0;
  for (let turn = 0; turn < HORIZON; turn++) {
    pool += culture * growth ** turn;
    while (pool >= greatPersonThreshold(civ, earned)) pool -= greatPersonThreshold(civ, earned++);
    other += otherPace;
    const built = Number.isFinite(wonderTurns) ? Math.min(wonders, Math.floor((turn + 1) / wonderTurns)) : 0;
    if (earned + built + Math.floor(other) >= missing) return turn + 1;
  }
  return Infinity;
}

/**
 * How many turns this civilization needs to finish each victory at its current rates, as a
 * player would reckon it: science against the techs and spaceship still missing, gold against
 * the bank, culture against the milestones and the United Nations, and the army it can see
 * against the capitals it still has to take. Infinity means the path is out of reach for now.
 */
export function projectedFinish(state: GameState, civ: Civilization): Record<VictoryPath, number> {
  const cities = Object.values(state.cities).filter(c => c.ownerCivId === civ.id);
  const never: Record<VictoryPath, number> = { domination: Infinity, tech: Infinity, cultural: Infinity, economic: Infinity };
  if (!cities.length) return never;
  const yields = cities.map(c => computeCityYields(state, c));
  const income = computeEmpireIncome(state, civ, yields);
  const prods = yields.map(y => y.prod);
  // Each path is reckoned as if committed to it, programs included.
  const science = income.science + programRate(cities, prods, civ, 'science');
  const gold = income.gold + programRate(cities, prods, civ, 'gold');
  const research = (goal: string) => researchTurns(state, civ, goal, science);
  const over = (remaining: number, rate: number) => turnsToGather(remaining, rate, civ.era);
  const workshops = yields.map(y => y.prod).sort((a, b) => b - a);
  // A player builds wonders and modules in its best few cities at once.
  const builders = workshops.slice(0, 3).reduce((sum, p) => sum + p, 0);
  const has = (wonder: string) => cities.some(c => c.wonders?.includes(wonder));

  // Spaceflight: the techs and parts still missing, then the flight.
  let tech: number;
  if (civ.arrivalTurn !== undefined) tech = Math.max(0, civ.arrivalTurn - state.turn);
  else if (!ownsOriginalCapital(state, civ)) tech = Infinity;
  else {
    const parts = MODULES.filter(id => !civ.spaceshipModules.includes(id));
    const build = [...parts, ...(has('apollo_program') ? [] : ['apollo_program'])];
    const work = build.reduce((sum, id) => sum + getProductionItemCost('wonder', id, civ), 0);
    const techs = Math.max(0, ...build.map(id => research(BUILDINGS_BY_ID[id]!.unlockTech!)));
    tech = Math.max(techs, over(work, builders)) + ARRIVAL_TURNS;
  }

  // Economic: Standing to target + Economics + World Bank production + branch openings.
  let economic: number;
  const capital = cities.find(c => c.isCapital);
  if (!capital) economic = Infinity;
  else {
    // Committed economic empires build Markets, Banks, and routes; floor avoids Era 1 divide-by-zero distortion.
    const standingRate = Math.max(cities.length * 4 + 6, economicStandingRate(state, civ.id));
    const standingNeeded = Math.max(0, standingTarget(state) - (civ.economicStanding ?? 0));
    const standingTurns = standingNeeded > 0 ? over(standingNeeded, standingRate) : 0;
    const capProd = Math.max(1, computeCityYields(state, capital).prod);
    const wbCost = getProductionItemCost('wonder', 'world_bank', civ);
    const wbProgress = capital.productionQueue[0]?.id === 'world_bank' ? capital.productionProgress : 0;
    const chartered = hasWorldBank(state, civ.id);
    const charterTurns = chartered ? 0 : Math.ceil(Math.max(0, wbCost - wbProgress) / capProd);
    const preCharterTurns = chartered ? 0 : Math.max(research('economics'), standingTurns) + charterTurns;
    const needed = branchesRequired(state, civ.id);
    const open = openBranchCount(state, civ.id);
    let branchTurns = 0;
    if (open < needed) {
      const rivals = livingRivals(state, civ.id);
      const openingTurns: number[] = [];
      const candidates: number[] = [];
      for (const r of rivals) {
        const b = branchState(state, civ.id, r.id);
        if (b?.status === 'open') continue;
        if (b?.status === 'opening') {
          openingTurns.push(Math.max(1, (b.readyTurn ?? state.turn + 1) - state.turn));
        } else {
          const p = branchPrice(state, civ.id, r.id);
          const warPenalty = relation(state, civ.id, r.id).status === 'war' ? 6 : 0;
          candidates.push(p + warPenalty * Math.max(10, gold));
        }
      }
      const stillToOpen = Math.max(0, needed - open - openingTurns.length);
      candidates.sort((a, b) => a - b);
      const goldNeeded = candidates.slice(0, stillToOpen).reduce((s, c) => s + c, 0);
      // Account for gold accumulated while waiting for the charter rather than double-counting.
      const fundTurns = goldNeeded > civ.gold ? Math.max(0, over(goldNeeded - civ.gold, gold) - preCharterTurns) : 0;
      const openWait = stillToOpen > 0 ? fundTurns + BALANCE.branch.openTurns : 0;
      const pendingWait = openingTurns.length ? Math.max(...openingTurns.slice(0, needed - open)) : 0;
      branchTurns = Math.max(openWait, pendingWait);
    }
    economic = preCharterTurns + branchTurns;
  }

  // The army this court can see across its contacts, for conquest and for recovering a wonder.
  const contacts = state.civs.filter(r => r.id !== civ.id && r.templateId !== 'barbarians' &&
    !isEliminated(state, r) && relation(state, civ.id, r.id).met);
  const ratio = civPower(state, civ.id) / Math.max(1, ...contacts.map(r => knownPower(state, civ, r)));
  const captureTurns = BALANCE.plans.capitalTurns / Math.min(3, Math.max(0.25, ratio));

  // Cultural: great people for the missing milestones, and the United Nations in the capital.
  const missing = Math.max(0, CULTURAL_TARGET - civ.culturalMilestones);
  const culture = yields.reduce((sum, y) => sum + y.culture, 0) + programRate(cities, prods, civ, 'culture');
  // Wonders, achievements and won-over towns have added milestones beside great people at this pace.
  const otherPace = Math.max(0, civ.culturalMilestones - (civ.greatPeople ?? 0)) / Math.max(20, state.turn);
  const un = BUILDINGS_BY_ID.united_nations!;
  const recovery = culturalObjective(state, civ);
  const assembly = has('united_nations') ? 0
    // Another court holds the United Nations: it has to be taken, or the path is closed.
    : recovery ? (recovery.recoverable ? captureTurns : Infinity)
    : research(un.unlockTech!) + over(getProductionItemCost('wonder', un.id, civ), workshops[0] ?? 0);
  // Every wonder is a milestone: those still unclaimed that this court can already build.
  const claimed = new Set(Object.values(state.cities).flatMap(c => c.wonders ?? []));
  const open = Object.values(BUILDINGS_BY_ID).filter(b => b.kind === 'wonder' && !claimed.has(b.id) &&
    (!b.unlockTech || civ.unlockedTechs.includes(b.unlockTech)));
  const wonderCost = open.length ? open.reduce((sum, b) => sum + getProductionItemCost('wonder', b.id, civ), 0) / open.length : 0;
  const wonderTurns = open.length && builders > 0 ? Math.ceil(wonderCost / builders) : Infinity;
  const cultural = civ.unAssemblyTurn !== undefined
    ? Math.max(0, civ.unAssemblyTurn - state.turn)
    : Math.max(assembly, milestoneTurns(civ, missing, culture, otherPace, open.length, wonderTurns)) + BALANCE.culture.assemblyTurns;

  // Domination: capitals still needed, each taking longer the weaker the army against what it can see.
  const progress = victoryProgress(state, civ);
  const required = capitalsRequired(originalCapitalIds(state).length);
  const needed = Math.max(0, Math.round(required * (1 - progress.capitalGoal)));
  const domination = !needed ? 0 : !contacts.length ? Infinity : needed * captureTurns;

  return { domination, tech, cultural, economic };
}

/**
 * When `observer` believes `rival` will win, in turns, using only what it can know: full
 * estimates through a delegation or alliance, otherwise the public signals (a launched ship's
 * arrival, a World Bank under construction). Undefined when the court cannot tell.
 */
export function rivalFinish(state: GameState, observer: Civilization, rival: Civilization): number | undefined {
  let publicTurns: number | undefined;
  if (rival.arrivalTurn !== undefined) publicTurns = Math.max(0, rival.arrivalTurn - state.turn);
  if (rival.unAssemblyTurn !== undefined) {
    const t = Math.max(0, rival.unAssemblyTurn - state.turn);
    publicTurns = publicTurns === undefined ? t : Math.min(publicTurns, t);
  }
  const clock = economicClock(state, rival.id);
  if (clock && clock.remaining <= 2) {
    const t = clock.remaining <= 1 && clock.nextReadyTurn !== undefined
      ? Math.max(0, clock.nextReadyTurn - state.turn)
      : clock.remaining * BALANCE.branch.openTurns;
    publicTurns = publicTurns === undefined ? t : Math.min(publicTurns, t);
  }
  if (hasCourtIntel(state, observer, rival)) {
    const full = Math.min(...Object.values(projectedFinish(state, rival)));
    return publicTurns === undefined ? full : Math.min(publicTurns, full);
  }
  return publicTurns;
}

/** True when `rival` will visibly win before `civ` can finish any path of its own. */
export function losingRace(state: GameState, civ: Civilization, rival: Civilization): boolean {
  const theirs = rivalFinish(state, civ, rival);
  if (theirs === undefined) return false;
  return theirs < Math.min(...Object.values(projectedFinish(state, civ)));
}

/**
 * Choose the victory this court can finish soonest. The leader's natural path and this match's
 * temperament only shade the estimate; a committed path is kept unless another projects clearly
 * faster, so work already done is not thrown away for a rounding difference.
 */
function adaptiveVictoryPath(state: GameState, civ: Civilization): VictoryPath {
  if (civ.arrivalTurn !== undefined) return 'tech';
  // Two endgames within reach: compare them exactly, queue and stockpiled production included.
  const finish = closingRace(state, civ);
  if (finish) return finish;
  const turns = projectedFinish(state, civ);
  if (PATH_ORDER.every(path => !Number.isFinite(turns[path]))) return legacyVictoryPath(state, civ);
  const natural = NATURAL_PATH[CIVS_BY_ID[civ.templateId]?.personality.style ?? ''];
  const mood = temperament(state, civ).paths;
  const weighted = (path: VictoryPath) =>
    turns[path] * (1 - (path === natural ? BALANCE.plans.styleEdgePercent / 100 : 0) - mood[path] / 4);
  const best = PATH_ORDER.reduce((a, b) => (weighted(b) < weighted(a) ? b : a));
  const committed = civ.aiVictoryPath;
  if (committed && weighted(committed) <= weighted(best) * (1 + BALANCE.plans.switchMarginPercent / 100)) return committed;
  return best;
}

/** The path choice before the adaptive planner: progress scores, a personality head start and 0.12 hysteresis. */
export function legacyVictoryPath(state: GameState, civ: Civilization): VictoryPath {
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
