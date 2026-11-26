import { rebuildBorders, resolveLoyalty, cultureOutput } from './borders.js';
import { availableResource, updateContacts } from './diplomacy.js';
import {
  CIVS_BY_ID,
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
import type { SimEvent } from '../commands/types.js';
import { getNeighbors8, getTileIndex, wrapX } from '../grid/iso.js';
import type { City, Civilization, GameState, Tile } from '../state/types.js';
import { recomputeVisibility } from './visibility.js';

export interface CityYields {
  happyCap: number;
  food: number;
  netFood: number;
  prod: number;
  trade: number;
  culture: number;
  scienceBonusPct: number;
  coastScience: number;
}

export function foodToGrow(pop: number): number {
  return 16 + 6 * pop + Math.floor(0.5 * pop * pop);
}

export function calculateRushBuyCost(itemCost: number, productionProgress: number): number {
  const remaining = Math.max(0, itemCost - productionProgress);
  let cost = Math.ceil(remaining * 3.5);
  if (productionProgress === 0 && remaining > 0) {
    cost = Math.ceil(cost * 1.25);
  }
  return cost;
}

export function getProductionItemCost(kind: 'unit' | 'building' | 'wonder', id: string): number {
  if (kind === 'unit') return UNITS_BY_ID[id]?.cost ?? 9999;
  if (kind === 'building') return BUILDINGS_BY_ID[id]?.cost ?? 9999;
  return 150;
}

function getTileYieldForCity(
  tile: Tile,
  city: City,
  civ: Civilization,
): { food: number; prod: number; trade: number } {
  const tDef = TERRAIN_BY_ID[tile.terrain];
  let food = tDef?.food ?? 0;
  let prod = tDef?.prod ?? 0;
  let trade = tDef?.trade ?? 0;

  if (tile.resource) {
    const rDef = RESOURCES_BY_ID[tile.resource];
    if (rDef) {
      food += rDef.bonusYields.food ?? 0;
      prod += rDef.bonusYields.prod ?? 0;
      trade += rDef.bonusYields.trade ?? 0;
    }
  }

  if (
    city.buildings.includes('granary') &&
    (tile.terrain === 'grassland' || tile.terrain === 'plains')
  ) {
    food += 1;
  }
  if (city.buildings.includes('harbor') && tile.terrain === 'coast') {
    food += 1;
    trade += 1;
  }

  const effects = CIVS_BY_ID[civ.templateId]?.effects;
  if (tile.hasRiver || tile.terrain === 'desert') food += effects?.riverDesertFood ?? 0;
  if (civ.era >= 2 && tile.terrain === 'plains') {
    food += effects?.medievalPlainsFood ?? 0;
    trade += effects?.medievalPlainsTrade ?? 0;
  }
  return { food, prod, trade };
}

export function computeCityYields(state: GameState, city: City): CityYields {
  const { width, tiles } = state.map;
  const civ = state.civs.find((c) => c.id === city.ownerCivId)!;
  const centerTile = tiles[getTileIndex(city.pos.x, city.pos.y, width)]!;
  const centerYield = getTileYieldForCity(centerTile, city, civ);

  let food = Math.max(2, centerYield.food);
  let prod = Math.max(1, centerYield.prod);
  let trade = Math.max(1, centerYield.trade);
  const culture = cultureOutput(state, city);

  const candidateTiles = tiles.filter(
    (t) => t.ownerCityId === city.id && !(t.x === wrapX(city.pos.x, width) && t.y === city.pos.y),
  );

  const scoreTile = (t: Tile): number => {
    const y = getTileYieldForCity(t, city, civ);
    switch (city.focus) {
      case 'food':
        return y.food * 3 + y.prod + y.trade;
      case 'production':
        return y.prod * 3 + y.food + y.trade;
      case 'trade':
        return y.trade * 3 + y.food + y.prod;
      case 'balanced':
      default:
        return y.food * 1.4 + y.prod * 1.3 + y.trade;
    }
  };

  candidateTiles.sort((a, b) => scoreTile(b) - scoreTile(a));

  const luxuries = RESOURCE_LIST.filter(
    (r) => r.category === 'luxury' && availableResource(state, civ.id, r.id) > 0,
  );
  const happyCap = 3 + luxuries.length + (city.buildings.includes('temple') ? 2 : 0);
  const workingCitizens = Math.min(city.population, happyCap, candidateTiles.length);
  let coastScience = 0;
  for (let i = 0; i < workingCitizens; i++) {
    const y = getTileYieldForCity(candidateTiles[i]!, city, civ);
    if (candidateTiles[i]!.terrain === 'coast')
      coastScience += CIVS_BY_ID[civ.templateId]?.effects.coastScience ?? 0;
    food += y.food;
    prod += y.prod;
    trade += y.trade;
  }

  const netFood = food - city.population * 2;
  const scienceBonusPct = city.buildings.includes('library') ? 0.5 : 0;

  return { happyCap, coastScience, food, netFood, prod, trade, culture, scienceBonusPct };
}

function candidateCoast(state: GameState, city: City): boolean {
  return getNeighbors8(city.pos, state.map.width, state.map.height).some(
    (n) => state.map.tiles[getTileIndex(n.x, n.y, state.map.width)]!.terrain === 'coast',
  );
}
export function maxMoves(civ: Civilization, id: string): number {
  const def = UNITS_BY_ID[id]!,
    effects = CIVS_BY_ID[civ.templateId]?.effects;
  return (
    def.move +
    (def.domain === 'naval' ? (effects?.navalMove ?? 0) : 0) +
    (id === 'horseman' ? (effects?.horseMove ?? 0) : 0)
  );
}
export function getAvailableBuilds(
  state: GameState,
  city: City,
): {
  units: UnitDef[];
  buildings: BuildingDef[];
} {
  const civ = state.civs.find((c) => c.id === city.ownerCivId);
  const unlocked = new Set(civ?.unlockedTechs ?? []);

  const units = UNIT_LIST.filter(
    (u) =>
      (u.unlockTech === null || unlocked.has(u.unlockTech)) &&
      u.requiredResources.every(
        (id) => availableResource(state, city.ownerCivId, id as ResourceId) > 0,
      ) &&
      (!u.canFoundCity || city.population >= 2) &&
      (u.domain !== 'naval' || candidateCoast(state, city)),
  );
  const buildings = BUILDING_LIST.filter(
    (b) => !city.buildings.includes(b.id) && (b.unlockTech === null || unlocked.has(b.unlockTech)),
  );
  return { units, buildings };
}

export function getAvailableTechs(state: GameState, civId: string): TechDef[] {
  const civ = state.civs.find((c) => c.id === civId);
  if (!civ) return [];
  const unlocked = new Set(civ.unlockedTechs);
  return TECH_LIST.filter(
    (t) => !unlocked.has(t.id) && t.prerequisites.every((p) => unlocked.has(p)),
  );
}

export function completeCityProduction(
  state: GameState,
  city: City,
  civ: Civilization,
): SimEvent | null {
  const activeItem = city.productionQueue[0];
  if (!activeItem) return null;

  const itemCost = getProductionItemCost(activeItem.kind, activeItem.id);
  const overflow = Math.min(
    Math.floor(itemCost * 0.5),
    Math.max(0, city.productionProgress - itemCost),
  );
  city.productionQueue.shift();
  city.productionProgress = overflow;

  let spawnedUnitId: string | undefined;
  if (activeItem.kind === 'unit') {
    const unitDef = UNITS_BY_ID[activeItem.id];
    if (unitDef) {
      state.nextEntitySeq += 1;
      spawnedUnitId = `unit_${civ.templateId}_${state.nextEntitySeq}`;
      state.units[spawnedUnitId] = {
        id: spawnedUnitId,
        typeId: unitDef.id,
        ownerCivId: civ.id,
        pos: { x: city.pos.x, y: city.pos.y },
        hp: 6,
        maxHp: 6,
        movesLeft: maxMoves(civ, unitDef.id),
        isArmy: false,
        veteranTier: 0,
        winsCount: 0,
        fortified: false,
        cargoUnitIds: [],
      };
      if (unitDef.id === 'settler' && city.population > 1) {
        city.population -= 1;
      }
    }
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
    spawnedUnitId,
  };
}

export function researchCost(civ: Civilization, tech: TechDef): number {
  const discount =
    tech.id === 'navigation' ? (CIVS_BY_ID[civ.templateId]?.effects.navigationDiscount ?? 0) : 0;
  return tech.cost * (1 - discount);
}

export function tradeIncome(cityYields: Iterable<CityYields>, rate: number) {
  let trade = 0;
  let bonus = 0;
  for (const city of cityYields) {
    trade += city.trade;
    bonus += city.coastScience + Math.floor(city.trade * rate * city.scienceBonusPct);
  }
  return {
    scienceGain: Math.round(trade * rate) + bonus,
    goldIncome: Math.round(trade * (1 - rate)),
  };
}

export function resolveEndTurn(state: GameState, civId: string): SimEvent[] {
  const events: SimEvent[] = [];
  const civ = state.civs.find((c) => c.id === civId);
  if (!civ) return events;

  const civCities = Object.values(state.cities)
    .filter((c) => c.ownerCivId === civId)
    .sort((a, b) => a.id.localeCompare(b.id));

  let maintenance = 0;

  // 1. City Yields
  const cityYieldMap = new Map<string, CityYields>();
  for (const city of civCities) {
    const yields = computeCityYields(state, city);
    cityYieldMap.set(city.id, yields);
    for (const bId of city.buildings) {
      maintenance += BUILDINGS_BY_ID[bId]?.maintenance ?? 0;
    }
  }

  // 2. Global Trade Split
  const { scienceGain, goldIncome } = tradeIncome(cityYieldMap.values(), civ.scienceRate);

  // 3. Treasury & Upkeep
  civ.gold += Math.floor(civ.gold * (CIVS_BY_ID[civ.templateId]?.effects.interest ?? 0));
  civ.gold += goldIncome - maintenance;
  if (civ.gold < 0) {
    civ.gold = 0;
    civ.scienceRate = Math.max(0, Math.round((civ.scienceRate - 0.1) * 10) / 10);
  }

  // 4. Tech Progress
  if (civ.activeTechId) {
    const tech = TECHS_BY_ID[civ.activeTechId];
    if (tech) {
      civ.techProgress += scienceGain;
      const cost = researchCost(civ, tech);
      if (civ.techProgress >= cost) {
        const overflow = civ.techProgress - cost;
        if (!civ.unlockedTechs.includes(tech.id)) {
          civ.unlockedTechs.push(tech.id);
          if (tech.era > civ.era) civ.era = tech.era;
        }
        events.push({ type: 'TECH_UNLOCKED', civId: civ.id, techId: tech.id });
        civ.activeTechId = null;
        civ.techProgress = overflow;
      }
    }
  }

  // 5. City Growth & Production + 6. Culture
  for (const city of civCities) {
    const yields = cityYieldMap.get(city.id)!;
    city.foodProgress = Math.max(0, city.foodProgress + yields.netFood);
    const needed = foodToGrow(city.population);
    if (city.foodProgress >= needed) {
      const hasGranary = city.buildings.includes('granary');
      city.population += 1;
      city.foodProgress = hasGranary ? Math.floor(needed * 0.5) : 0;
      events.push({ type: 'CITY_GREW', cityId: city.id, population: city.population });
    }

    const activeItem = city.productionQueue[0];
    if (
      activeItem &&
      (activeItem.kind !== 'unit' ||
        UNITS_BY_ID[activeItem.id]!.requiredResources.every(
          (id) => availableResource(state, civId, id as ResourceId) > 0,
        ))
    ) {
      city.productionProgress +=
        yields.prod *
        (activeItem.id === 'settler'
          ? 1 + (CIVS_BY_ID[civ.templateId]?.effects.settlerProduction ?? 0)
          : 1);
      const itemCost = getProductionItemCost(activeItem.kind, activeItem.id);
      if (city.productionProgress >= itemCost) {
        const completedEv = completeCityProduction(state, city, civ);
        if (completedEv) events.push(completedEv);
      }
    }

    city.cultureTotal += yields.culture;
  }
  if (civCities.length) {
    rebuildBorders(state);
    const loyalty = resolveLoyalty(state, civId);
    if (loyalty.some((e) => e.type === 'CITY_FLIPPED')) rebuildBorders(state);
    events.push({ type: 'BORDERS_CHANGED' }, ...loyalty);
  }

  // 7. Unit Refresh & Idle Healing
  for (const unit of Object.values(state.units)) {
    if (unit.ownerCivId !== civId) continue;
    const def = UNITS_BY_ID[unit.typeId];
    const maxMove = def ? maxMoves(civ, def.id) : 1;
    const wasIdle = unit.movesLeft === maxMove || unit.fortified;
    unit.movesLeft = maxMove;

    if (wasIdle && unit.hp < unit.maxHp) {
      const tile = state.map.tiles[getTileIndex(unit.pos.x, unit.pos.y, state.map.width)];
      const inCity = civCities.some((c) => c.pos.x === unit.pos.x && c.pos.y === unit.pos.y);
      const healPct = inCity ? 0.4 : tile?.ownerCivId === civId ? 0.25 : 0.15;
      const healAmount = Math.max(1, Math.round(unit.maxHp * healPct));
      unit.hp = Math.min(unit.maxHp, unit.hp + healAmount);
    }
  }

  for (const player of state.civs) recomputeVisibility(state, player.id);
  updateContacts(state);

  // Preserve founding capital identities through capture using their stable IDs.
  if (!state.winner && civ.templateId !== 'barbarians') {
    const rivals = state.civs.filter((c) => c.id !== civId && c.templateId !== 'barbarians');
    const cities = Object.values(state.cities);
    const dominates =
      cities.filter((c) => c.ownerCivId === civId).length >= cities.length * 0.75 ||
      rivals.every((r) => state.cities['city_' + r.templateId + '_1']?.ownerCivId === civId);
    if (cities.length > 0 && rivals.length > 0 && dominates) {
      state.winner = { civId, victoryType: 'domination' };
      events.push({ type: 'VICTORY', civId, victoryType: 'domination' });
    }
  }

  // 8. Advance active civ / turn
  const nextIndex = (state.activeCivIndex + 1) % state.civs.length;
  if (nextIndex === 0) {
    state.turn += 1;
  }
  state.activeCivIndex = nextIndex;
  const nextCiv = state.civs[nextIndex]!;
  events.push({
    type: 'TURN_ENDED',
    civId,
    nextCivId: nextCiv.id,
    turn: state.turn,
  });

  return events;
}
