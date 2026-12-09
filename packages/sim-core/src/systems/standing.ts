import { BALANCE, CIVS_BY_ID, RESOURCES_BY_ID } from '@meridian/content';
import type { SimEvent } from '../commands/types.js';
import { getNeighbors8, getTileIndex } from '../grid/iso.js';
import type { BranchState, City, CivId, GameState } from '../state/types.js';
import { freightPowered, railLink } from './caravans.js';
import { atWar, availableResource, isEmbargoed, pairKey, relation } from './diplomacy.js';
import { campaignHandicap } from './handicap.js';
import { isEliminated } from './victory.js';
import { knowsCity } from './visibility.js';

export interface StandingBreakdown {
  foreignRouteCount: number;
  partnerCount: number;
  domesticRouteCount: number;
  luxuryCount: number;
  strategicCount: number;
  industrialCityCount: number;
  bankCount: number;
  marketCount: number;
  foreignRoutes: number;
  partnerBonus: number;
  domesticRoutes: number;
  luxuries: number;
  strategics: number;
  industrialCities: number;
  banks: number;
  markets: number;
  total: number;
}

/** Whether `city` is connected to `capital` by a continuous `railLink` path (capital itself is 0-hop connected). */
export function isRailConnectedToCapital(state: GameState, city: City, capital: City): boolean {
  if (city.id === capital.id) return true;
  const { width, height, tiles } = state.map;
  const start = getTileIndex(capital.pos.x, capital.pos.y, width);
  const goal = getTileIndex(city.pos.x, city.pos.y, width);
  if (!tiles[start]?.hasRailroad || !tiles[goal]?.hasRailroad) return false;
  const visited = new Set<number>([start]);
  let frontier = [start];
  while (frontier.length) {
    const next: number[] = [];
    for (const index of frontier) {
      for (const p of getNeighbors8(tiles[index]!, width, height)) {
        const n = getTileIndex(p.x, p.y, width);
        if (visited.has(n) || !railLink(state, index, n)) continue;
        const tile = tiles[n]!;
        if (tile.hasBarbarianCamp || (tile.ownerCivId && atWar(state, city.ownerCivId, tile.ownerCivId))) continue;
        if (n === goal) return true;
        visited.add(n);
        next.push(n);
      }
    }
    frontier = next;
  }
  return false;
}

/** Economic Standing required to charter the World Bank, scaled down on smaller (<6 civ) maps. */
export function standingTarget(state: Pick<GameState, 'civs'>): number {
  const civs = state.civs.filter((c) => c.templateId !== 'barbarians').length;
  if (civs >= 6) return BALANCE.standing.target;
  return Math.round((BALANCE.standing.target * Math.max(0.55, (civs - 1) / 5)) / 50) * 50;
}

/** Per-source Economic Standing earned at the end of each turn. */
export function standingBreakdown(state: GameState, civId: CivId): StandingBreakdown {
  const cfg = BALANCE.standing;
  const civ = state.civs.find((c) => c.id === civId);
  if (!civ || civ.templateId === 'barbarians' || isEliminated(state, civ)) {
    return {
      foreignRouteCount: 0, partnerCount: 0, domesticRouteCount: 0,
      luxuryCount: 0, strategicCount: 0, industrialCityCount: 0, bankCount: 0, marketCount: 0,
      foreignRoutes: 0, partnerBonus: 0, domesticRoutes: 0,
      luxuries: 0, strategics: 0, industrialCities: 0, banks: 0, markets: 0, total: 0,
    };
  }
  const owned = Object.values(state.cities).filter((c) => c.ownerCivId === civId);
  const capital = owned.find((c) => c.isCapital);
  const powered = freightPowered(state, civId);

  let foreignRouteCount = 0;
  let domesticRouteCount = 0;
  const partners = new Set<string>();
  let industrialCityCount = 0;
  let bankCount = 0;
  let marketCount = 0;

  for (const city of owned) {
    for (const route of city.tradeRoutes ?? []) {
      if (route.partnerId !== civId) {
        foreignRouteCount++;
        partners.add(route.partnerId);
      } else {
        domesticRouteCount++;
      }
    }
    if (powered && capital && city.buildings.includes('factory') && isRailConnectedToCapital(state, city, capital)) {
      industrialCityCount++;
    }
    if (city.buildings.includes('bank')) bankCount++;
    if (city.buildings.includes('market')) marketCount++;
  }

  let luxuryCount = 0;
  let strategicCount = 0;
  for (const res of Object.values(RESOURCES_BY_ID)) {
    if (res.category === 'bonus') continue;
    if (availableResource(state, civId, res.id) > 0) {
      if (res.category === 'luxury') luxuryCount++;
      else if (res.category === 'strategic') strategicCount++;
    }
  }

  const partnerCount = partners.size;
  const foreignRoutes = foreignRouteCount * cfg.foreignRoute;
  const partnerBonus = partnerCount * cfg.partnerBonus;
  const domesticRoutes = domesticRouteCount * cfg.domesticRoute;
  const luxuries = luxuryCount * cfg.luxury;
  const strategics = strategicCount * cfg.strategic;
  const industrialCities = industrialCityCount * cfg.industrialCity;
  const banks = bankCount * cfg.bank;
  const markets = marketCount * cfg.market;

  const rawTotal = foreignRoutes + partnerBonus + domesticRoutes + luxuries + strategics + industrialCities + banks + markets;
  const standingBonus = CIVS_BY_ID[civ.templateId]?.effects.standingPercent ?? 0;
  const handicapScale = 1 + campaignHandicap(state, civ).yieldPercent / 100;
  const total = Math.round(rawTotal * (1 + standingBonus) * handicapScale);

  return {
    foreignRouteCount, partnerCount, domesticRouteCount,
    luxuryCount, strategicCount, industrialCityCount, bankCount, marketCount,
    foreignRoutes, partnerBonus, domesticRoutes,
    luxuries, strategics, industrialCities, banks, markets,
    total,
  };
}

export function economicStandingRate(state: GameState, civId: CivId): number {
  return standingBreakdown(state, civId).total;
}

/** True when `civId` currently holds the World Bank wonder in its own capital. */
export function hasWorldBank(state: GameState, civId: CivId): boolean {
  return Object.values(state.cities).some(
    (c) => c.ownerCivId === civId && c.isCapital && c.wonders?.includes('world_bank'),
  );
}

/** Living non-barbarian rivals of `civId`. */
export function livingRivals(state: GameState, civId: CivId) {
  return state.civs.filter(
    (c) => c.id !== civId && c.templateId !== 'barbarians' && !isEliminated(state, c),
  );
}

/** Number of open World Bank branches required for an economic victory. */
export function branchesRequired(state: GameState, civId: CivId): number {
  const rivals = livingRivals(state, civId).length;
  const totalCourts = state.civs.filter((c) => c.templateId !== 'barbarians').length;
  const slack = totalCourts >= 6 ? BALANCE.branch.slack.large : totalCourts >= 4 ? BALANCE.branch.slack.small : 0;
  return Math.max(1, rivals - slack);
}

/** Branch state for `ownerCivId` inside `hostCivId`'s capital, if any. */
export function branchState(state: GameState, ownerCivId: CivId, hostCivId: CivId): BranchState | undefined {
  return state.diplomacy[pairKey(ownerCivId, hostCivId)]?.branches?.[ownerCivId];
}

/** Count of established ('open') World Bank branches `civId` holds in living rival capitals. */
export function openBranchCount(state: GameState, civId: CivId): number {
  let count = 0;
  for (const rival of livingRivals(state, civId)) {
    if (branchState(state, civId, rival.id)?.status === 'open') count++;
  }
  return count;
}

/** Fog-honest diplomatic standing of `civId` with `targetCivId` used for branch pricing. */
function branchDiplomaticOpinion(state: GameState, civId: CivId, targetCivId: CivId): number {
  const pair = relation(state, civId, targetCivId);
  let score = 0;
  if (pair.status === 'alliance') score += 4;
  if ((pair.friendshipUntil ?? 0) > state.turn) score += 3;
  if (pair.delegations?.includes(civId)) score += 1;
  if (pair.delegations?.includes(targetCivId)) score += 1;
  if (pair.deals.some((d) => d.expires > state.turn)) score += 2;
  if ((pair.denouncedUntil ?? 0) > state.turn) score -= 3;
  if (pair.pastWarTurn !== undefined && state.turn - pair.pastWarTurn < 40) score -= 2;
  for (const mem of pair.memories?.[targetCivId] ?? []) {
    if (mem.until > state.turn) score += mem.change;
  }
  return score;
}

/** Gold cost for `civId` to open a World Bank branch in `targetCivId`'s capital (fog-honest). */
export function branchPrice(state: GameState, civId: CivId, targetCivId: CivId): number {
  const cfg = BALANCE.branch;
  const actor = state.civs.find((c) => c.id === civId);
  const targetCities = Math.max(
    1,
    Object.values(state.cities).filter(
      (c) => c.ownerCivId === targetCivId && (!actor || knowsCity(actor, c, state.map.width)),
    ).length,
  );
  const base = cfg.baseGold + cfg.goldPerTargetCity * targetCities;
  const pair = relation(state, civId, targetCivId);
  const opinion = branchDiplomaticOpinion(state, civId, targetCivId);
  let modifier = 0;
  if (opinion > 0) {
    modifier -= Math.round((Math.min(8, opinion) / 8) * cfg.opinionDiscountPercent);
  } else if (opinion < 0) {
    modifier += Math.round((Math.min(8, -opinion) / 8) * cfg.hostileSurchargePercent);
  }
  if (pair.status === 'alliance') modifier -= cfg.allyDiscountPercent;
  if (isEmbargoed(state, civId, targetCivId)) modifier += cfg.embargoSurchargePercent;
  const scaled = Math.round((base * (100 + modifier)) / 100);
  return Math.max(1, Math.max(Math.round(base * 0.25), scaled));
}

export interface EconomicClock {
  branchesOpen: number;
  branchesOpening: number;
  branchesNeeded: number;
  remaining: number;
  nextReadyTurn?: number;
}

/** Public economic victory clock once a court holds its World Bank charter. */
export function economicClock(state: GameState, civId: CivId): EconomicClock | undefined {
  if (!hasWorldBank(state, civId)) return undefined;
  const needed = branchesRequired(state, civId);
  let open = 0;
  let opening = 0;
  let nextReadyTurn: number | undefined;
  for (const rival of livingRivals(state, civId)) {
    const b = branchState(state, civId, rival.id);
    if (!b) continue;
    if (b.status === 'open') open++;
    else if (b.status === 'opening') {
      opening++;
      if (b.readyTurn !== undefined && (nextReadyTurn === undefined || b.readyTurn < nextReadyTurn)) {
        nextReadyTurn = b.readyTurn;
      }
    }
  }
  return {
    branchesOpen: open,
    branchesOpening: opening,
    branchesNeeded: needed,
    remaining: Math.max(0, needed - open),
    nextReadyTurn,
  };
}

/** Mature any in-progress World Bank branch openings owned by `civId` whose readyTurn has arrived. */
export function advanceOpeningBranches(state: GameState, civId: CivId): SimEvent[] {
  const events: SimEvent[] = [];
  for (const rival of livingRivals(state, civId)) {
    const pair = state.diplomacy[pairKey(civId, rival.id)];
    const branch = pair?.branches?.[civId];
    if (!branch || branch.status !== 'opening') continue;
    if (branch.readyTurn !== undefined && state.turn >= branch.readyTurn) {
      branch.status = 'open';
      delete branch.readyTurn;
      events.push({ type: 'BRANCH_OPENED', civId, targetCivId: rival.id });
    }
  }
  return events;
}

