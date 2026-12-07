import { createUnit, maxMoves, upgradeLine } from './units.js';
import { advanceCaravans, caravanFleet, closeHostileRoutes } from './caravans.js';
import { findShipLaunch } from './pathfinding.js';
import { campaignHandicap } from './handicap.js';
import { depositCopies, rebuildBorders, resolveLoyalty, cultureOutput } from './borders.js';
import { ECONOMIC_TARGET, economicWorth, checkVictory, isEliminated, recordVictoryStages, removeDefeatedForces } from './victory.js';
import { activeEmbargoesAgainst, atWar, availableResource, pairKey, recordRivalAlarm, relation, updateContacts } from './diplomacy.js';
import {
  BALANCE,
  CIVS_BY_ID,
  EARTHWORKS_TECH,
  GOVERNMENTS_BY_ID,
  HEALING,
  IMPROVEMENTS,
  IMPROVEMENTS_BY_ID,
  buildingBonus,
  RESOURCE_LIST,
  BUILDINGS_BY_ID,
  BUILDING_LIST,
  RESOURCES_BY_ID,
  TECHS_BY_ID,
  TECH_LIST,
  TERRAIN_BY_ID,
  UNITS_BY_ID,
  UNIT_LIST,
  type BuildingDef,
  type TechDef,
  type UnitDef,
  type ResourceId,
} from '@meridian/content';
import { awardCulturalAchievements, governmentPerk, governmentYield as governedYield, perkDiscount, perkRestReduction } from './perks.js';
import type { SimEvent } from '../commands/types.js';
import { getNeighbors8, getTileIndex, wrapX } from '../grid/iso.js';
import type { City, Civilization, GameState, ProductionOrder, Tile, Unit } from '../state/types.js';
import { recomputeVisibility } from './visibility.js';
import { stirBarbarians } from './barbarians.js';

export interface CityYields {
  happyCap: number;
  food: number;
  netFood: number;
  prod: number;
  trade: number;
  culture: number;
  science: number;
  gold: number;
}

export function healingPerTurn(state: GameState, unit: Unit, resting: boolean): number {
  const inCity = Object.values(state.cities).some(c => c.ownerCivId === unit.ownerCivId &&
    c.pos.x === unit.pos.x && c.pos.y === unit.pos.y);
  const tile = state.map.tiles[getTileIndex(unit.pos.x, unit.pos.y, state.map.width)]!;
  const rate = inCity ? HEALING.city : tile.ownerCivId === unit.ownerCivId ? HEALING.territory : HEALING.field;
  return Math.max(1, Math.round(unit.maxHp * rate)) + (resting ? HEALING.restBonusHp : 0);
}

export function foodToGrow(pop: number): number {
  return 16 + 6 * pop + Math.floor(0.5 * pop * pop);
}

export function calculateRushBuyCost(
  itemCost: number,
  productionProgress: number,
  discount = 0,
): number {
  const remaining = Math.max(0, itemCost - productionProgress);
  let cost = Math.ceil(remaining * 3.5);
  if (productionProgress === 0 && remaining > 0) {
    cost = Math.ceil(cost * 1.25);
  }
  return Math.ceil(cost * (1 - discount));
}

export function getProductionItemCost(
  kind: City['productionQueue'][number]['kind'],
  id: string,
  civ?: Civilization,
): number {
  if (kind === 'unit') return Math.ceil((UNITS_BY_ID[id]?.cost ?? 9999) * (1 - perkDiscount(civ, kind, id)));
  const def = BUILDINGS_BY_ID[id];
  const effects = civ && CIVS_BY_ID[civ.templateId]?.effects;
  const discount =
    civ && id === 'library'
      ? effects?.libraryDiscount
      : 0;
  return Math.ceil((def?.cost ?? 9999) * (1 - (discount ?? 0) - perkDiscount(civ, kind, id)));
}

export function productionRate(civ: Civilization, id: string, output: number) {
  if (id === 'world_bank') return 1;
  return output * (id === 'settler' ? 1 + (CIVS_BY_ID[civ.templateId]?.effects.settlerProduction ?? 0) : 1);
}

export function turnsToFinish(cost: number, progress: number, rate: number) {
  if (progress + rate >= cost) return 1;
  return rate > 0 ? Math.ceil((cost - progress) / rate) : null;
}

// Keep today's workshop output fixed and count the orders that will run before the proposed project.
export function workshopTurns(state: GameState, city: City, civ: Civilization, orders: ProductionOrder[],
  available = getAvailableBuilds(state,city)) {
  const output = computeCityYields(state,city).prod;
  let progress = city.productionQueue[0]?.id === 'world_bank' && orders[0]?.id !== 'world_bank' ? 0 : city.productionProgress;
  let turns = 0;
  for (let item of orders) {
    if (!isProductionAvailable(available,item)) {
      const upgrade = item.kind === 'unit' && UNITS_BY_ID[item.id]?.upgradesTo;
      if (upgrade && available.units.some(u => u.id === upgrade)) item = {kind:'unit',id:upgrade};
      else if (productionBlock(state,city,item) === 'waiting') return Infinity;
      else {
        if (item.id === 'world_bank') progress = 0;
        continue;
      }
    }
    const cost = getProductionItemCost(item.kind,item.id,civ);
    const rate = productionRate(civ,item.id,output);
    if (item.id === 'world_bank') progress = turns === 0 && city.productionQueue[0]?.id === item.id ? city.bankTurns ?? 0 : 0;
    const duration = turnsToFinish(cost,progress,rate);
    if (duration === null) return Infinity;
    turns += duration;
    progress = Math.min(Math.floor(cost / 2), Math.max(0, progress + duration * rate - cost));
  }
  return turns;
}

export function productionGoldPrice(civ: Civilization, order: City['productionQueue'][number], progress: number): number {
  const discount = order.kind === 'unit' && civ.era === 4 ? CIVS_BY_ID[civ.templateId]?.effects.unitRushDiscount : 0;
  return calculateRushBuyCost(getProductionItemCost(order.kind, order.id, civ), progress, discount);
}

export function affordableDefender(civ: Civilization, availableUnits: readonly UnitDef[],
  canPay: (price: number) => boolean = price => price <= civ.gold) {
  return availableUnits
    .filter(unit => unit.domain === 'land' && unit.attack > 0 && !unit.canFoundCity)
    .sort((a, b) => b.defense - a.defense || b.attack - a.attack)
    .find(unit => canPay(productionGoldPrice(civ, { kind: 'unit', id: unit.id }, 0)));
}

export function tileYields(
  tile: Tile,
  civ: Civilization,
  city?: City,
): { food: number; prod: number; trade: number } {
  const tDef = TERRAIN_BY_ID[tile.terrain];
  let food = tDef?.food ?? 0;
  let prod = tDef?.prod ?? 0;
  let trade = tDef?.trade ?? 0;

  if (tile.resource) {
    const rDef = RESOURCES_BY_ID[tile.resource];
    if (rDef && (!rDef.revealTech || civ.unlockedTechs.includes(rDef.revealTech))) {
      food += rDef.bonusYields.food ?? 0;
      prod += rDef.bonusYields.prod ?? 0;
      trade += rDef.bonusYields.trade ?? 0;
    }
  }

  for (const id of city?.buildings ?? []) {
    const bonus = BUILDINGS_BY_ID[id]?.effects.tileBonus;
    if (!bonus?.terrains.includes(tile.terrain)) continue;
    food += bonus.food ?? 0;
    prod += bonus.prod ?? 0;
    trade += bonus.trade ?? 0;
  }
  const effects = CIVS_BY_ID[civ.templateId]?.effects;
  if (tile.hasRiver || tile.terrain === 'desert') food += effects?.riverDesertFood ?? 0;
  if (tile.hasRiver && tile.hasRoad && civ.unlockedTechs.includes('engineering')) trade++;
  if (civ.era >= 2 && tile.terrain === 'plains') {
    food += effects?.medievalPlainsFood ?? 0;
    trade += effects?.medievalPlainsTrade ?? 0;
  }
  const yields = { food, prod, trade };
  const improvement = tile.improvement && IMPROVEMENTS_BY_ID[tile.improvement];
  if (improvement) yields[improvement.yield] += improvementBonus(improvement, civ);
  return yields;
}

/** An improvement's yield bonus: its base plus each later technology the civilization knows. */
export function improvementBonus(improvement: (typeof IMPROVEMENTS)[number], civ: Pick<Civilization, 'unlockedTechs'>) {
  return improvement.bonus + improvement.techBonus.reduce((sum, t) => sum + (civ.unlockedTechs.includes(t.tech) ? t.bonus : 0), 0);
}

function cityOwnedTiles(state: GameState, city: City): Array<{ tile: Tile; index: number }> {
  const { width, height, tiles } = state.map;
  const r = Math.max(5, city.borderLevel);
  const owned: Array<{ tile: Tile; index: number }> = [];
  const y0 = Math.max(0, city.pos.y - r);
  const y1 = Math.min(height - 1, city.pos.y + r);
  const maxDx = Math.min(r, Math.floor((width - 1) / 2));
  for (let y = y0; y <= y1; y++) {
    for (let dx = -maxDx; dx <= maxDx; dx++) {
      const index = y * width + wrapX(city.pos.x + dx, width);
      const tile = tiles[index]!;
      if (tile.ownerCityId === city.id) owned.push({ tile, index });
    }
  }
  return owned;
}

export function rankedCitizenPlots(candidates: { tile: Tile }[], civ: Civilization, city?: City) {
  const focus = city?.focus ?? 'balanced';
  const plots = candidates.map(({ tile }) => {
    const yields = tileYields(tile, civ, city);
    const { food, prod, trade } = yields;
    const score = focus === 'balanced' ? food * 1.4 + prod * 1.3 + trade :
      food + prod + trade + 2 * (focus === 'food' ? food : focus === 'production' ? prod : trade);
    const locked = city?.lockedTiles.some(p => p.x === tile.x && p.y === tile.y) ?? false;
    return { tile, yields, score, locked };
  });
  return plots.sort((a, b) => Number(b.locked) - Number(a.locked) ||
    Number(!!b.tile.improvement) - Number(!!a.tile.improvement) || b.score - a.score);
}

export function cityWorkforce(state: GameState, city: City) {
  const civ = state.civs.find(c => c.id === city.ownerCivId)!;
  const candidates = cityOwnedTiles(state, city)
    .filter(({ tile }) => tile.x !== city.pos.x || tile.y !== city.pos.y);
  const plots = rankedCitizenPlots(candidates, civ, city);
  const luxuries = RESOURCE_LIST.filter(r => r.category === 'luxury' && availableResource(state, civ.id, r.id) > 0);
  const warWeariness = Math.min(BALANCE.warWeariness.maxPenalty, wearyWars(state, civ.id));
  const happyCap = Math.max(1, 3 + luxuries.length + buildingBonus(city.buildings, 'happiness') - warWeariness);
  const workers = Math.min(city.population, happyCap, plots.length);
  if (!civ.isHuman && city.focus !== 'production') keepGrowing(state, city, civ, plots, workers);
  return { plots, happyCap, workers };
}

/**
 * In a computer court's city not told to favor production, citizens keep at least one food to spare when its land
 * allows it: the lowest-food worked plot gives way to the best-fed idle plot until the city can grow.
 * Locked plots stay worked. Reorders `plots` so the first `workers` entries are the worked ones.
 */
function keepGrowing(state: GameState, city: City, civ: Civilization, plots: ReturnType<typeof rankedCitizenPlots>, workers: number) {
  const center = state.map.tiles[getTileIndex(city.pos.x, city.pos.y, state.map.width)]!;
  const need = city.population * 2 + 1 - Math.max(2, tileYields(center, civ, city).food);
  let food = plots.slice(0, workers).reduce((sum, p) => sum + p.yields.food, 0);
  while (food < need) {
    let out = -1, into = -1;
    for (let i = 0; i < workers; i++)
      if (!plots[i]!.locked && (out < 0 || plots[i]!.yields.food < plots[out]!.yields.food)) out = i;
    for (let i = workers; i < plots.length; i++)
      if (into < 0 || plots[i]!.yields.food > plots[into]!.yields.food) into = i;
    if (out < 0 || into < 0 || plots[into]!.yields.food <= plots[out]!.yields.food) return;
    food += plots[into]!.yields.food - plots[out]!.yields.food;
    [plots[out], plots[into]] = [plots[into]!, plots[out]!];
  }
}

/**
 * Wars that weigh on the home front. A war you started is felt at once; a war
 * forced on you is only resented once it has dragged past the grace period.
 */
export function wearyWars(state: GameState, civId: string): number {
  return state.civs.filter(r => {
    if (r.id === civId || r.templateId === 'barbarians' || isEliminated(state, r) || !atWar(state, civId, r.id)) return false;
    const pair = state.diplomacy[pairKey(civId, r.id)];
    if (!pair?.aggressor || pair.aggressor === civId) return true;
    return state.turn - (pair.pastWarTurn ?? state.turn) >= BALANCE.warWeariness.defenderGraceTurns;
  }).length;
}

export function terraformPlots(state: GameState, city: City) {
  const civ = state.civs.find(c => c.id === city.ownerCivId)!;
  if (!civ.unlockedTechs.includes(EARTHWORKS_TECH.id)) return [];
  const occupied = new Set([...Object.values(state.cities), ...Object.values(state.units)
    .filter(unit => atWar(state, civ.id, unit.ownerCivId))].map(actor => getTileIndex(actor.pos.x, actor.pos.y, state.map.width)));
  return cityOwnedTiles(state, city).flatMap(({ tile, index }) => {
    if (tile.ownerCivId !== civ.id || occupied.has(index) ||
        tile.hasRuins || tile.hasVillage || tile.hasBarbarianCamp) return [];
    const work = EARTHWORKS_TECH.earthworks!.find(rule => rule.from === tile.terrain);
    return work ? [{tile, work}] : [];
  });
}

export function growthPlots(state: GameState, city: City, plots?: ReturnType<typeof cityWorkforce>['plots']) {
  if (!city.pendingImprovements) return [];
  const {width, height, tiles} = state.map;
  const civ = state.civs.find(c => c.id === city.ownerCivId)!;
  const centers = new Set(Object.values(state.cities).map(c => getTileIndex(c.pos.x, c.pos.y, width)));
  return (plots ?? cityWorkforce(state, city).plots).flatMap(({tile}) => {
    if (tile.hasBarbarianCamp || tile.hasRuins || tile.hasVillage ||
        tile.terrain === 'ocean' || centers.has(getTileIndex(tile.x, tile.y, width))) return [];
    const resource = tile.resource && RESOURCES_BY_ID[tile.resource];
    const visible = resource && (!resource.revealTech || civ.unlockedTechs.includes(resource.revealTech));
    const matching = visible && IMPROVEMENTS.find(i => i.resources.includes(resource.id));
    if (matching && resource && resource.category !== 'bonus') {
      return tile.improvement === matching.id ? [] : [{tile, improvement: matching, extraCopies: depositCopies(tile, matching.id) - depositCopies(tile)}];
    }
    if (tile.improvement || tile.terrain === 'mountain') return [];
    const adjacent = getNeighbors8(tile, width, height).some(p => {
      if (p.x === city.pos.x && p.y === city.pos.y) return true;
      const neighbor = tiles[getTileIndex(p.x, p.y, width)]!;
      return neighbor.ownerCityId === city.id && !!neighbor.improvement;
    });
    if (!adjacent) return [];
    const improvement = matching || IMPROVEMENTS.find(i => i.terrains.includes(tile.terrain));
    return improvement ? [{tile, improvement, extraCopies: 0}] : [];
  });
}

export function computeCityYields(state: GameState, city: City, workforce = cityWorkforce(state, city)): CityYields {
  const civ = state.civs.find(c => c.id === city.ownerCivId)!;
  const governmentYield = (yieldType: 'gold' | 'science' | 'production') => governedYield(state, civ, city, yieldType);
  const handicap = campaignHandicap(state, civ);
  const scale = 1 + handicap.yieldPercent / 100;
  const bonus = handicap.cityYield;
  const center = state.map.tiles[getTileIndex(city.pos.x, city.pos.y, state.map.width)]!;
  const centerYield = tileYields(center, civ, city);
  let food = Math.max(2, centerYield.food);
  let prod = Math.max(1, centerYield.prod);
  let trade = Math.max(1, centerYield.trade);
  const culture = cultureOutput(state, city);
  const { plots, workers, happyCap } = workforce;
  let coastScience = 0;
  const effects = CIVS_BY_ID[civ.templateId]?.effects;
  for (let i = 0; i < workers; i++) {
    const { tile, yields: y } = plots[i]!;
    if (tile.terrain === 'coast') {
      coastScience += effects?.coastScience ?? 0;
      if (civ.era >= 2) trade += effects?.coastGold ?? 0;
    }
    food += y.food;
    prod += y.prod;
    trade += y.trade;
  }

  const netFood = food - city.population * 2;
  const scienceBonusPct =
    buildingBonus(city.buildings, 'scienceMultiplier') +
    (civ.era === 4 ? (effects?.modernScience ?? 0) : 0) +
    (governmentPerk(civ)?.sciencePercent ?? 0) / 100;
  trade = Math.round(
    trade * (1 + buildingBonus([...city.buildings, ...(city.wonders ?? [])], 'tradeMultiplier')),
  );
  const factory = city.buildings.includes('factory') && civ.era >= 3;
  const prodMult =
    buildingBonus(city.buildings, 'productionMultiplier') -
    (city.buildings.includes('nuclear_plant') && city.buildings.includes('power_plant')
      ? (BUILDINGS_BY_ID.power_plant?.effects.productionMultiplier ?? 0)
      : 0);
  prod =
    Math.floor(
      prod *
        (1 +
          prodMult +
          (factory
            ? (BUILDINGS_BY_ID.factory!.effects.productionMultiplier ?? 0) *
              (effects?.factoryOutput ?? 0)
            : 0)),
    ) + (factory ? (effects?.factoryProduction ?? 0) : 0);
  const uniBonus = civ.era >= 3 && city.buildings.includes('university') && effects?.libraryDiscount ? 2 : 0;
  const citizenScience = workers + Math.floor((city.population - workers) / 2);

  return {
    happyCap,
    science: Math.max(
      0,
      Math.floor(
        (governmentYield('science') + bonus +
          Math.floor(
            (citizenScience +
              (city.isCapital ? 2 : 0) +
              coastScience +
              uniBonus +
              buildingBonus(city.buildings, 'science')) *
              (1 + scienceBonusPct),
          )) *
          scale,
      ),
    ),
    gold:
      Math.floor(trade * scale * (1 + (governmentPerk(civ)?.goldPercent ?? 0) / 100)) + governmentYield('gold') -
      city.buildings.reduce((sum, id) => sum + (BUILDINGS_BY_ID[id]?.maintenance ?? 0), 0),
    food,
    netFood,
    prod: Math.max(1, Math.floor((prod + bonus + governmentYield('production')) * scale)),
    trade,
    culture,
  };
}

export function getAvailableBuilds(
  state: GameState,
  city: City,
  treasury?: number,
): {
  units: UnitDef[];
  buildings: BuildingDef[];
} {
  const civ = state.civs.find((c) => c.id === city.ownerCivId);
  const unlocked = new Set(civ?.unlockedTechs ?? []);

  const trainable = UNIT_LIST.filter(
    (u) =>
      (u.unlockTech === null || unlocked.has(u.unlockTech)) &&
      u.requiredResources.every(
        (id) => availableResource(state, city.ownerCivId, id as ResourceId) > 0,
      ) &&
      (!u.canFoundCity || city.population >= 2) &&
      (u.domain !== 'naval' || !!(civ && findShipLaunch(state, city.pos, u, civ))),
  );
  const trainableIds = new Set(trainable.map((u) => u.id));
  // Phase out an obsolete unit once any later unit of its line can be trained, even when a step in
  // between waits on a resource: a Pikeman leaves the list once Riflemen can be trained without Saltpeter.
  // A line never gives up its role: a transport stays until a successor that also carries troops.
  const units = trainable.filter((u) => !upgradeLine(u.id).some(next => trainableIds.has(next.id) &&
    (!(u.cargoCapacity ?? 0) || (next.cargoCapacity ?? 0) > 0)));
  const cities = Object.values(state.cities);
  const owned = cities.filter((c) => c.ownerCivId === city.ownerCivId);
  const cityTerrains = new Set(cityOwnedTiles(state, city).map(({ tile }) => tile.terrain));
  const buildings = BUILDING_LIST.filter((b) => {
    if (b.unlockTech && !unlocked.has(b.unlockTech)) return false;
    if (b.requiresOwnedTerrain && !cityTerrains.has(b.requiresOwnedTerrain)) return false;
    if (b.kind === 'building') {
      if (b.id === 'power_plant' && city.buildings.includes('nuclear_plant')) return false;
      // A building another has replaced leaves the list once the replacement is known or standing.
      if (BUILDING_LIST.some(r => r.replaces === b.id && (city.buildings.includes(r.id) || !r.unlockTech || unlocked.has(r.unlockTech))))
        return false;
      return !city.buildings.includes(b.id);
    }
    if (b.program) return city.buildings.includes(b.program.venue) && (city.programReadyTurn?.[b.id] ?? 0) <= state.turn;
    if (b.kind === 'project') {
      const {built,queued,capacity} = caravanFleet(state,city.ownerCivId);
      return built < capacity && (built + queued < capacity || city.productionQueue.some(p => p.id === b.id));
    }
    if (b.id === 'world_bank' && (!city.isCapital || (treasury ?? (civ ? economicWorth(civ) : 0)) < ECONOMIC_TARGET))
      return false;
    if (
      b.kind === 'module' &&
      (!owned.some((c) => c.wonders?.includes('apollo_program')) ||
        civ?.spaceshipModules.includes(b.id))
    )
      return false;
    const scope = b.kind === 'module' || b.id === 'apollo_program' ? owned : cities;
    return (
      !scope.some((c) => c.wonders?.includes(b.id)) &&
      !owned.some((c) => c.id !== city.id && c.productionQueue.some((item) => item.id === b.id))
    );
  });
  return { units, buildings };
}

export function isProductionAvailable(builds: ReturnType<typeof getAvailableBuilds>, item: City['productionQueue'][number]) {
  return item.kind === 'unit'
    ? builds.units.some(u => u.id === item.id)
    : builds.buildings.some(b => b.id === item.id && (b.kind === 'module' ? 'wonder' : b.kind) === item.kind);
}

/**
 * Why a queued order is not buildable this turn. 'waiting' orders resume on
 * their own (a settler waiting for the city to grow, a ship waiting for a
 * clear launch tile); 'unavailable' orders will never become buildable as-is.
 */
export function productionBlock(state: GameState, city: City, item: City['productionQueue'][number]): 'waiting' | 'unavailable' | null {
  if (isProductionAvailable(getAvailableBuilds(state, city), item)) return null;
  // An already commissioned Bank can regain its funding. A lost capital or wonder race cannot.
  if (item.id === 'world_bank' && city.productionQueue.some(order => order.id === item.id) &&
      isProductionAvailable(getAvailableBuilds(state, city, ECONOMIC_TARGET), item)) return 'waiting';
  if (item.kind !== 'unit') return 'unavailable';
  const civ = state.civs.find(c => c.id === city.ownerCivId)!;
  const def = UNITS_BY_ID[item.id];
  if (!def || (def.unlockTech && !civ.unlockedTechs.includes(def.unlockTech))) return 'unavailable';
  // A lost or blockaded strategic resource pauses the order until supply returns.
  // Phased out by its own replacement.
  if (def.upgradesTo && getAvailableBuilds(state, city).units.some(u => u.id === def.upgradesTo)) return 'unavailable';
  return 'waiting';
}

export function latestGovernmentTier(civ: Civilization): TechDef | undefined {
  return TECH_LIST.filter(t => t.governments && civ.unlockedTechs.includes(t.id)).at(-1);
}

export function pendingGovernmentTier(civ: Civilization): TechDef | undefined {
  const tier = latestGovernmentTier(civ);
  const answered = civ.lastGovernmentOffer ?? (civ.governmentId && GOVERNMENTS_BY_ID[civ.governmentId]?.civic);
  return tier?.id !== answered ? tier : undefined;
}

export function getAvailableTechs(state: GameState, civId: string): TechDef[] {
  const civ = state.civs.find((c) => c.id === civId);
  if (!civ) return [];
  const unlocked = new Set(civ.unlockedTechs);
  return TECH_LIST.filter(
    (t) => !unlocked.has(t.id) && t.prerequisites.every((p) => unlocked.has(p)),
  );
}

export function startWorldBank(city: City, firstTurn: number): SimEvent {
  city.productionProgress = 0;
  delete city.bankTurns;
  return { type: 'GLOBAL_ALERT', civId: city.ownerCivId, project: 'world_bank',
    turn: firstTurn + BUILDINGS_BY_ID.world_bank!.cost - 1 };
}

export function trainCityUnit(state: GameState, city: City, civ: Civilization, def: UnitDef): Unit | undefined {
  const pos = def.domain === 'naval' ? findShipLaunch(state, city.pos, def, civ) : city.pos;
  if (!pos) return;
  const id = 'unit_' + civ.templateId + '_' + ++state.nextEntitySeq;
  const unit = createUnit(id, civ, def.id, pos);
  state.units[id] = unit;
  if (def.canFoundCity && city.population > 1) city.population--;
  return unit;
}

export function completeCityProduction(
  state: GameState,
  city: City,
  civ: Civilization,
): SimEvent | null {
  const activeItem = city.productionQueue[0];
  if (!activeItem) return null;
  const unitDef = activeItem.kind === 'unit' ? UNITS_BY_ID[activeItem.id] : undefined;
  const trained = unitDef && trainCityUnit(state, city, civ, unitDef);
  if (activeItem.kind === 'unit' && !trained) return null;

  const itemCost = getProductionItemCost(activeItem.kind, activeItem.id, civ);
  const overflow = Math.min(
    Math.floor(itemCost * 0.5),
    Math.max(0, city.productionProgress - itemCost),
  );
  city.productionQueue.shift();
  city.lastCompletedProduction = { ...activeItem, turn: state.turn };
  city.productionProgress = overflow;

  if (activeItem.kind === 'project') {
    if (state.scenarioId === 'exchange' && civ.isHuman && city.id === 'city_greece_1' && activeItem.id === 'trade_fair')
      state.scenarioFair = true;
    const program = BUILDINGS_BY_ID[activeItem.id]?.program;
    if (program?.cooldownTurns)
      city.programReadyTurn = { ...city.programReadyTurn,
        [activeItem.id]: state.turn + Math.max(1, program.cooldownTurns - perkRestReduction(civ, activeItem.id)) };
    if (activeItem.id === 'caravan') city.caravans = (city.caravans ?? 0) + 1;
    else if (program?.yield === 'gold') civ.gold += program.amount;
    else if (program?.yield === 'science') civ.techProgress += program.amount;
    else if (program?.yield === 'culture') {
      city.cultureTotal += program.amount;
      civ.greatPersonCulture = (civ.greatPersonCulture ?? 0) + program.amount;
      civ.festivalsHosted = (civ.festivalsHosted ?? 0) + 1;
    }
  } else if (activeItem.kind === 'wonder') {
    if (BUILDINGS_BY_ID[activeItem.id]?.kind === 'module') civ.spaceshipModules.push(activeItem.id);
    else {
      (city.wonders ??= []).push(activeItem.id);
      civ.culturalMilestones++;
    }
    delete city.bankTurns;
  } else if (activeItem.kind === 'building') {
    if (!city.buildings.includes(activeItem.id)) {
      city.buildings.push(activeItem.id);
    }
  }

  return {
    type: 'PRODUCTION_COMPLETED',
    cityId: city.id,
    kind: activeItem.kind,
    id: activeItem.id,
    spawnedUnitId: trained?.id,
  };
}

/** Culture needed for this civ's next Great Person (each one costs more than the last). */
export function greatPersonThreshold(civ: Pick<Civilization, 'templateId' | 'greatPeople'>, extra = 0): number {
  return (CIVS_BY_ID[civ.templateId]?.effects.greatPersonThreshold ?? 240) +
    BALANCE.culture.greatPersonStep * ((civ.greatPeople ?? 0) + extra);
}

export function researchCost(civ: Civilization, tech: TechDef, state: GameState): number {
  const discount =
    tech.id === 'navigation' ? (CIVS_BY_ID[civ.templateId]?.effects.navigationDiscount ?? 0) : 0;
  const rivals = state.civs.filter(
    (r) =>
      r.id !== civ.id &&
      r.templateId !== 'barbarians' &&
      relation(state, civ.id, r.id).met &&
      r.unlockedTechs.includes(tech.id) && !isEliminated(state, r),
  );
  const { diffusionPercent, diffusionRivals } = BALANCE.research;
  const cost = Math.ceil(tech.cost * (1 - discount) * (100 - diffusionPercent * Math.min(diffusionRivals, rivals.length)) / 100);
  return Math.max(1, cost - (civ.researchBoosts?.[tech.id] ?? 0));
}

export function computeEmpireIncome(
  state: GameState,
  civ: Civilization,
  yields: Iterable<CityYields> = Object.values(state.cities)
    .filter((city) => city.ownerCivId === civ.id)
    .map((city) => computeCityYields(state, city)),
) {
  const baseInterest = CIVS_BY_ID[civ.templateId]?.effects.interest ?? 0;
  const bankingInterest = civ.unlockedTechs.includes('banking') ? 0.01 : 0;
  const interestRate = Math.max(baseInterest, bankingInterest);
  // Interest pays on the first part of the treasury only, so a hoard does not compound toward the gold victory.
  let gold = Math.floor(Math.min(civ.gold, BALANCE.economy.interestBalanceCap) * interestRate);
  let cityGold = 0;
  let science = 0;
  for (const city of yields) {
    cityGold += city.gold;
    science += city.science;
  }
  const embargoes = activeEmbargoesAgainst(state, civ.id);
  const embargoPenalty = embargoes > 0 && cityGold > 0
    ? Math.floor(cityGold * Math.min(45, embargoes * BALANCE.embargo.tradeIncomePenaltyPercent) / 100)
    : 0;
  gold += cityGold - embargoPenalty;
  return { gold, science };
}

export function resolveEndTurn(state: GameState, civId: string): SimEvent[] {
  const events: SimEvent[] = [];
  const civ = state.civs.find((c) => c.id === civId);
  if (!civ) return events;

  if (civ.templateId === 'barbarians') events.push(...stirBarbarians(state, civ));
  if (civ.governmentId && civ.governmentSince !== undefined && state.turn === civ.governmentSince + BALANCE.governments.traditionTurns)
    events.push({ type: 'GOVERNMENT_TRADITION', civId: civ.id, governmentId: civ.governmentId });
  const civCities = Object.values(state.cities)
    .filter((c) => c.ownerCivId === civId)
    .sort((a, b) => a.id.localeCompare(b.id));

  const cityYieldMap = new Map(civCities.map((city) => [city.id, computeCityYields(state, city)]));
  const income = computeEmpireIncome(state, civ, cityYieldMap.values());
  // Transfer active peace reparations owed by this court.
  for (const pair of Object.values(state.diplomacy)) {
    const rep = pair.reparations;
    if (!rep || rep.payer !== civId) continue;
    if (rep.until <= state.turn) { delete pair.reparations; continue; }
    const payee = state.civs.find((c) => c.id === rep.payee);
    if (!payee || isEliminated(state, payee)) { delete pair.reparations; continue; }
    const payment = Math.min(rep.goldPerTurn, Math.max(0, Math.floor(civ.gold + income.gold)));
    if (payment > 0) {
      civ.gold -= payment;
      payee.gold += payment;
    }
  }
  civ.gold += income.gold;
  // Bankruptcy: an empty treasury cannot pay upkeep, so the most expensive
  // building is sold off rather than run for free (Civ V's rule).
  for (let sold = 0; civ.gold < 0 && sold < BALANCE.economy.bankruptcySalesPerTurn; sold++) {
    const sale = civCities.flatMap(city => city.buildings.map(id => ({city, id, upkeep: BUILDINGS_BY_ID[id]?.maintenance ?? 0})))
      .filter(b => b.upkeep > 0)
      .sort((a, b) => b.upkeep - a.upkeep || a.city.population - b.city.population || a.city.id.localeCompare(b.city.id) || a.id.localeCompare(b.id))[0];
    if (!sale) break;
    sale.city.buildings = sale.city.buildings.filter(id => id !== sale.id);
    events.push({ type: 'BUILDING_SOLD', cityId: sale.city.id, buildingId: sale.id });
  }
  civ.gold = Math.max(0, civ.gold);

  // 4. Tech Progress. Science earned with no discovery chosen is banked, not lost.
  if (!civ.activeTechId) civ.techProgress += income.science;
  if (civ.activeTechId) {
    const tech = TECHS_BY_ID[civ.activeTechId];
    if (tech) {
      civ.techProgress += income.science;
      const cost = researchCost(civ, tech, state);
      if (civ.techProgress >= cost) {
        const overflow = civ.techProgress - cost;
        if (!civ.unlockedTechs.includes(tech.id)) {
          civ.unlockedTechs.push(tech.id);
          if (tech.era > civ.era) {
            civ.era = tech.era;
            if (civ.isHuman || state.activeCivIndex < (state.sharedSeats ?? 0)) civ.pendingEraTech = tech.id;
            events.push({ type: 'ERA_ADVANCED', civId, era: civ.era });
          }
        }
        events.push({ type: 'TECH_UNLOCKED', civId: civ.id, techId: tech.id });
        civ.activeTechId = null;
        civ.techProgress = overflow;
      }
    }
  }

  // 5. City Growth & Production + 6. Culture
  for (const city of civCities) {
    events.push(...advanceCaravans(state,city));
    const yields = cityYieldMap.get(city.id)!;
    city.foodProgress += yields.netFood;
    // A city lives off its store first and shrinks only after a sustained famine,
    // so a passing dip (war weariness, a lost luxury) does not cost citizens.
    if (city.foodProgress < 0 && yields.netFood < 0 && BALANCE.economy.starvation && city.population > 1) {
      city.starvingTurns = (city.starvingTurns ?? 0) + 1;
      if (city.starvingTurns >= BALANCE.economy.starvationGraceTurns) {
        city.population -= 1;
        delete city.starvingTurns;
        city.lockedTiles = city.lockedTiles.slice(0, city.population);
        events.push({ type: 'CITY_STARVED', cityId: city.id, population: city.population });
      }
    } else if (yields.netFood >= 0) delete city.starvingTurns;
    if (city.foodProgress < 0) city.foodProgress = 0;
    const needed = foodToGrow(city.population);
    if (city.foodProgress >= needed) {
      city.population += 1;
      city.pendingImprovements = (city.pendingImprovements ?? 0) + 1;
      city.foodProgress = Math.floor(needed * buildingBonus(city.buildings, 'foodRetention'));
      events.push({ type: 'CITY_GREW', cityId: city.id, population: city.population });
    }

    let activeItem = city.productionQueue[0];
    let available = activeItem && isProductionAvailable(getAvailableBuilds(state, city), activeItem);
    // Orders that can no longer be built leave the queue. Their hammers stay in
    // the city's stockpile and carry into the next order, so a lost wonder race
    // costs the wonder, not the work.
    // A queued unit made obsolete by research is built as its replacement.
    const obsolete = activeItem?.kind === 'unit' && !available && UNITS_BY_ID[activeItem.id]?.upgradesTo;
    if (obsolete && getAvailableBuilds(state, city).units.some(u => u.id === obsolete)) {
      activeItem = city.productionQueue[0] = { kind: 'unit', id: obsolete };
      available = true;
    }
    while (activeItem && !available && productionBlock(state, city, activeItem) === 'unavailable') {
      city.productionQueue.shift();
      delete city.bankTurns;
      if (activeItem.id === 'world_bank') city.productionProgress = 0;
      events.push(activeItem.kind === 'wonder'
        ? { type: 'WONDER_LOST', cityId: city.id, wonderId: activeItem.id, progress: city.productionProgress }
        : { type: 'QUEUE_ITEM_DROPPED', cityId: city.id, kind: activeItem.kind, id: activeItem.id });
      activeItem = city.productionQueue[0];
      available = activeItem && isProductionAvailable(getAvailableBuilds(state, city), activeItem);
    }
    if (activeItem && !available) {
      // Units can stockpile production. The Bank counts only funded turns.
      if (activeItem.id !== 'world_bank') {
        const cost = getProductionItemCost(activeItem.kind, activeItem.id, civ);
        city.productionProgress = Math.min(cost, city.productionProgress + yields.prod);
      }
    } else if (activeItem?.id === 'world_bank') {
      city.bankTurns = (city.bankTurns ?? 0) + 1;
      city.productionProgress = city.bankTurns;
      if (city.bankTurns >= BUILDINGS_BY_ID.world_bank!.cost) {
        const completed = completeCityProduction(state, city, civ);
        if (completed) events.push(completed);
      }
    } else if (activeItem && available) {
      city.productionProgress +=
        yields.prod *
        (activeItem.id === 'settler'
          ? 1 + (CIVS_BY_ID[civ.templateId]?.effects.settlerProduction ?? 0)
          : 1);
      const itemCost = getProductionItemCost(activeItem.kind, activeItem.id, civ);
      if (city.productionProgress >= itemCost) {
        const completedEv = completeCityProduction(state, city, civ);
        if (completedEv) events.push(completedEv);
      }
    }

    if (activeItem?.id !== 'world_bank' && city.productionQueue[0]?.id === 'world_bank')
      events.push(startWorldBank(city, state.turn + 1));
    city.cultureTotal += yields.culture;
    civ.greatPersonCulture = (civ.greatPersonCulture ?? 0) + yields.culture;
  }
  let earned = 0;
  let pool = civ.greatPersonCulture ?? 0;
  while (true) {
    const threshold = greatPersonThreshold(civ, earned);
    if (pool < threshold) break;
    pool -= threshold;
    earned++;
  }
  if (earned > 0) {
    civ.greatPersonCulture = pool;
    civ.greatPeople = (civ.greatPeople ?? 0) + earned;
    civ.culturalMilestones += earned;
    events.push({ type: 'GREAT_PERSON', civId, count: earned });
  }
  events.push(...awardCulturalAchievements(state, civ));
  if (civCities.length) {
    rebuildBorders(state);
    const loyalty = resolveLoyalty(state, civId);
    if (loyalty.some((e) => e.type === 'CITY_FLIPPED')) rebuildBorders(state);
    events.push(...closeHostileRoutes(state));
    events.push({ type: 'BORDERS_CHANGED' }, ...loyalty);
    if (isEliminated(state, civ)) {
      removeDefeatedForces(state, civ);
      events.push({ type: 'CIV_ELIMINATED', civId });
    }
  }

  // 7. Unit Refresh & Idle Healing
  for (const unit of Object.values(state.units)) {
    if (unit.ownerCivId !== civId) continue;
    const def = UNITS_BY_ID[unit.typeId];
    const maxMove = def ? maxMoves(civ, def.id) : 1;
    const wasIdle = (unit.skippedMoves ?? unit.movesLeft) === maxMove || unit.fortified;
    delete unit.skippedMoves;
    unit.attacksUsed = 0;
    unit.movesLeft = unit.transportId ? 0 : maxMove;

    if ((wasIdle || unit.resting) && unit.hp < unit.maxHp) {
      unit.hp = Math.min(unit.maxHp, unit.hp + healingPerTurn(state, unit, !!unit.resting));
      if (unit.resting && unit.hp === unit.maxHp) {
        delete unit.resting;
        events.push({ type: 'UNIT_REST_CHANGED', unitId: unit.id, resting: false });
      }
    }
  }

  const hasUN = civCities.some((c) => c.wonders?.includes('united_nations'));
  if (hasUN && civ.culturalMilestones >= BALANCE.culture.milestoneTarget) {
    if (civ.unAssemblyTurn === undefined && BALANCE.culture.assemblyTurns > 0) {
      civ.unAssemblyTurn = state.turn + BALANCE.culture.assemblyTurns;
      civ.unVetoDelayTotal = 0;
      events.push({ type: 'GLOBAL_ALERT', civId: civ.id, project: 'united_nations', turn: civ.unAssemblyTurn });
    }
  } else if (civ.unAssemblyTurn !== undefined) {
    delete civ.unAssemblyTurn;
    delete civ.unVetoDelayTotal;
  }
  events.push(...recordVictoryStages(state, civ), ...recordRivalAlarm(state, civ), ...checkVictory(state, civ));

  // 8. Advance active civ / turn
  let nextIndex = state.activeCivIndex;
  do {
    nextIndex = (nextIndex + 1) % state.civs.length;
    if (nextIndex === 0) state.turn++;
  } while (nextIndex !== state.activeCivIndex && isEliminated(state, state.civs[nextIndex]!));
  state.activeCivIndex = nextIndex;
  for (const player of state.civs) recomputeVisibility(state, player.id);
  updateContacts(state);
  const nextCiv = state.civs[nextIndex]!;
  events.push({
    type: 'TURN_ENDED',
    civId,
    nextCivId: nextCiv.id,
    turn: state.turn,
  });

  return events;
}
