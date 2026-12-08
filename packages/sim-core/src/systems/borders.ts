import {
  BALANCE,
  buildingBonus,
  CIVS_BY_ID,
  IMPROVEMENTS_BY_ID,
  RESOURCES_BY_ID,
  TERRAIN_BY_ID,
  UNITS_BY_ID,
} from '@meridian/content';
import type { SimEvent } from '../commands/types.js';
import { chebyshevDistance, getNeighbors8, getTileIndex, wrapX } from '../grid/iso.js';
import type { City, GameState, Tile, Unit } from '../state/types.js';
import { atWar, pairKey, relation } from './diplomacy.js';
import { ensureCapital, isEliminated } from './victory.js';
import { governmentYield } from './perks.js';

export function foundingSiteBlock(tile: Tile, civId: string, cities: City[], width: number) {
  if (tile.terrain === 'ocean' || tile.terrain === 'coast' || tile.terrain === 'mountain')
    return 'Cannot found city on water or mountain';
  if (tile.ownerCivId && tile.ownerCivId !== civId) return 'Foreign territory';
  if (cities.some(city => chebyshevDistance(city.pos, tile, width) <= 2)) return 'Too close to an existing city';
}

export const ROAD_DIRECTIONS = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
] as const;
// Before explicit junctions were saved, adjacent cardinal road tiles connected.
export function roadConnected(a: Tile, b: Tile, dir: number): boolean {
  if (!a.hasRoad || !b.hasRoad) return false;
  if (a.roadLinks === undefined && b.roadLinks === undefined) return dir % 2 === 0;
  return (a.roadLinks === undefined || !!(a.roadLinks & (1 << dir))) &&
    (b.roadLinks === undefined || !!(b.roadLinks & (1 << ((dir+4)%8))));
}
export function cultureOutput(state: GameState, city: City): number {
  const civ = state.civs.find((c) => c.id === city.ownerCivId)!;
  const capital = city.isCapital
    ? 1 + (CIVS_BY_ID[civ.templateId]?.effects.capitalCulture ?? 0)
    : 0;
  const effects = CIVS_BY_ID[civ.templateId]?.effects;
  const temples = city.buildings.filter((b) => b === 'temple').length;
  const base =
    capital +
    (civ.era >= 3 ? temples * (effects?.templeCulture ?? 0) : 0) +
    (city.buildings.includes('library') ? (effects?.libraryCulture ?? 0) : 0) +
    (city.wonders?.length ?? 0) +
    buildingBonus(city.buildings, 'culturePerTurn');
  const total = civ.era === 4 ? Math.round(base * (1 + (effects?.modernCulture ?? 0))) : base;
  return Math.max(0, total + governmentYield(state, civ, city, 'culture'));
}

/** Copies supplied by this deposit while connected. Bonus resources only affect tile yields. */
export function depositCopies(tile: Tile, improvement = tile.improvement): number {
  if (!tile.resource || RESOURCES_BY_ID[tile.resource]?.category === 'bonus') return 0;
  const site = improvement && IMPROVEMENTS_BY_ID[improvement];
  return 1 + (site && site.resources.includes(tile.resource) ? site.extraResourceCopies : 0);
}

export function blocksDeposit(state: GameState, owner: string, unit: Unit) {
  return !unit.transportId && !!UNITS_BY_ID[unit.typeId]?.attack &&
    unit.ownerCivId !== owner && atWar(state, owner, unit.ownerCivId);
}

// Supply can reach an owned resource from any friendly city without paving the land.
export function* connectedDeposits(state: GameState, civId: string, cities: City[], allUnits: Unit[], truceWith?: string) {
  const {width, height, tiles} = state.map;
  const civ = state.civs.find(c => c.id === civId)!;
  const blockaded = new Set<number>();
  for (const u of allUnits) {
    if (u.ownerCivId !== truceWith && blocksDeposit(state, civId, u)) {
      blockaded.add(getTileIndex(u.pos.x, u.pos.y, width));
    }
  }
  const targets = new Set<number>();
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i]!;
    if (t.ownerCivId !== civId || !t.resource || blockaded.has(i)) continue;
    const def = RESOURCES_BY_ID[t.resource]!;
    if (
      def.category !== 'bonus' &&
      (!def.revealTech || civ.unlockedTechs.includes(def.revealTech))
    )
      targets.add(i);
  }
  if (!targets.size) return;
  const queue = cities
    .filter((c) => c.ownerCivId === civId)
    .map((c) => getTileIndex(c.pos.x, c.pos.y, width));
  const seen = new Set(queue);
  for (let head = 0; head < queue.length && targets.size; head++) {
    const i = queue[head]!,
      t = tiles[i]!;
    if (targets.delete(i)) {
      yield t;
    }
    if (TERRAIN_BY_ID[t.terrain]?.domain !== 'land') continue;
    for (const [dx, dy] of ROAD_DIRECTIONS) {
      const y = t.y + dy;
      if (y < 0 || y >= height) continue;
      const n = getTileIndex(t.x + dx, y, width),
        next = tiles[n]!;
      if (
        seen.has(n) ||
        (next.ownerCivId && next.ownerCivId !== civId) ||
        (TERRAIN_BY_ID[next.terrain]?.domain !== 'land' && !targets.has(n))
      )
        continue;
      seen.add(n);
      queue.push(n);
    }
  }
}
function connectResources(state: GameState, cities: City[]): void {
  const allUnits = Object.values(state.units);
  for (const civ of state.civs) {
    civ.resources = {};
    for (const tile of connectedDeposits(state, civ.id, cities, allUnits)) {
      tile.connectedResource = true;
      const resource = tile.resource!;
      civ.resources[resource] = (civ.resources[resource] ?? 0) + depositCopies(tile);
    }
  }
  // An export ends if its source is lost. Allocate older commitments first.
  const committed = new Map<string, number>();
  const pairs = Object.values(state.diplomacy);
  const deals = pairs.flatMap(pair => pair.deals).sort((a, b) => a.expires - b.expires);
  const kept = new Set(deals.filter(deal => {
    const key = deal.seller + '/' + deal.resource;
    const count = committed.get(key) ?? 0;
    const supply = state.civs.find(c => c.id === deal.seller)?.resources?.[deal.resource] ?? 0;
    if (deal.expires <= state.turn || count >= supply) return false;
    committed.set(key, count + 1);
    return true;
  }));
  for (const pair of pairs) pair.deals = pair.deals.filter(deal => kept.has(deal));
}
export function rebuildBorders(state: GameState): void {
  const { width, height, tiles } = state.map;
  const cities = Object.values(state.cities).sort((a, b) => a.id.localeCompare(b.id));
  const pressure = new Float64Array(tiles.length),
    claims = new Uint32Array(tiles.length);
  for (const t of tiles) {
    t.ownerCityId = null;
    t.ownerCivId = null;
    t.connectedResource = false;
  }
  for (const rel of Object.values(state.diplomacy)) rel.contested = 0;
  for (const city of cities) {
    const r = (city.borderLevel =
      1 + [20, 100, 300, 800].filter((n) => city.cultureTotal >= n).length);
    const bit = 1 << state.civs.findIndex((c) => c.id === city.ownerCivId);
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const y = city.pos.y + dy;
        if (y < 0 || y >= height || Math.abs(dx) + Math.abs(dy) > r + 1) continue;
        const i = y * width + wrapX(city.pos.x + dx, width);
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        const score = (city.cultureTotal + 10) / (distance * distance + 1);
        if (!(claims[i]! & bit)) {
          for (let j = 0; 1 << j <= claims[i]!; j++)
            if (claims[i]! & (1 << j)) {
              const other = state.civs[j]!.id,
                key = pairKey(city.ownerCivId, other);
              const rel = (state.diplomacy[key] ??= relation(state, city.ownerCivId, other));
              rel.contested++;
            }
          claims[i] = claims[i]! | bit;
        }
        if (score <= pressure[i]!) continue;
        pressure[i] = score;
        tiles[i]!.ownerCivId = city.ownerCivId;
        tiles[i]!.ownerCityId = city.id;
      }
  }
  for (const city of cities) {
    if (city.lockedTiles.length) city.lockedTiles = city.lockedTiles.filter(p =>
      tiles[getTileIndex(p.x, p.y, width)]?.ownerCityId === city.id);
  }
  connectResources(state, cities);
}
/**
 * Culture each civilization projects onto this city: the output of its cities
 * within the pressure radius, weighted by closeness. Distant heartlands do not
 * reach a frontier town; neighbours do.
 */
function localCulture(state: GameState, city: City, civId: string) {
  const radius = BALANCE.loyalty.pressureRadius;
  let total = 0;
  for (const other of Object.values(state.cities)) {
    if (other.ownerCivId !== civId) continue;
    const d = chebyshevDistance(city.pos, other.pos, state.map.width);
    if (d > radius) continue;
    total += cultureOutput(state, other) * (1 - d / (radius + 1)) + (other.id === city.id ? 0 : other.population * 0.25);
  }
  return total;
}
/** Allies and declared friends do not pull at each other's towns. */
function exertsPressure(state: GameState, owner: string, rival: string) {
  const pair = relation(state, owner, rival);
  return pair.status !== 'alliance' && (pair.friendshipUntil ?? 0) <= state.turn;
}
export function loyaltyOutlook(state: GameState, city: City) {
  const {width,height,tiles} = state.map;
  const neighbors = getNeighbors8(city.pos,width,height).map(n => tiles[getTileIndex(n.x,n.y,width)]!);
  const counts = new Map<string,number>();
  for (const tile of neighbors) {
    const owner = tile.ownerCivId;
    if (owner && owner !== city.ownerCivId && exertsPressure(state, city.ownerCivId, owner))
      counts.set(owner,(counts.get(owner) ?? 0)+1);
  }
  const contenders = [...counts].sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]));
  const rival = !city.isCapital && contenders[0] && contenders[0][1] >= 3 ? contenders[0][0] : null;
  const homeCulture = Math.round(localCulture(state, city, city.ownerCivId) * 10) / 10;
  const rivalCulture = rival ? Math.round(localCulture(state, city, rival) * 10) / 10 : 0;
  const garrison = Object.values(state.units).filter(u => u.pos.x === city.pos.x && u.pos.y === city.pos.y &&
    u.ownerCivId === city.ownerCivId && UNITS_BY_ID[u.typeId]!.attack > 0).length;
  const founder = state.civs.find(c => c.templateId !== 'barbarians' && c.id !== city.ownerCivId &&
    'city_' + c.templateId + '_1' === city.id && !isEliminated(state, c));
  const occupationDrain = founder ? BALANCE.loyalty.capturedCapitalDrain : 0;
  const culturalPressure = (rival ? Math.ceil((rivalCulture-homeCulture)*BALANCE.loyalty.pressureFactor) : 0) + occupationDrain;
  const garrisonProtection = Math.min(6, 3*garrison);
  const buildingProtection = buildingBonus(city.buildings,'loyaltyPerTurn');
  const pressure = culturalPressure-garrisonProtection;
  const loss = Math.max(0,Math.min(15,pressure)-buildingProtection);
  const rate = city.isCapital ? 0 : loss > 0 ? -loss : 4 + Math.max(0, buildingProtection - Math.max(0, pressure));
  const projected = Math.max(0,Math.min(100,city.loyalty+rate));
  return {neighbors,contenders,rival,homeCulture,rivalCulture,garrison,garrisonProtection,buildingProtection,
    culturalPressure,loss,rate,projected};
}
/** Move units out of a city that changed hands without a battle, or disband them if nowhere is safe. */
function evictGarrison(state: GameState, city: City, formerOwner: string) {
  const {width, height, tiles} = state.map;
  const occupied = new Set(Object.values(state.units).filter(u => u.ownerCivId !== formerOwner)
    .map(u => getTileIndex(u.pos.x, u.pos.y, width)));
  for (const c of Object.values(state.cities)) occupied.add(getTileIndex(c.pos.x, c.pos.y, width));
  const evicted = Object.values(state.units).filter(u => u.ownerCivId === formerOwner && u.pos.x === city.pos.x && u.pos.y === city.pos.y);
  if (!evicted.length) return;
  let refuge: {x:number;y:number} | undefined;
  for (let r = 1; r <= 4 && !refuge; r++) {
    for (let dy = -r; dy <= r && !refuge; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const y = city.pos.y + dy;
      if (y < 0 || y >= height) continue;
      const x = wrapX(city.pos.x + dx, width), i = getTileIndex(x, y, width), t = tiles[i]!;
      if (TERRAIN_BY_ID[t.terrain]?.domain !== 'land' || !TERRAIN_BY_ID[t.terrain]?.passable || occupied.has(i) || t.hasBarbarianCamp) continue;
      if (t.ownerCivId === city.ownerCivId) continue;
      refuge = {x, y};
      break;
    }
  }
  for (const unit of evicted) {
    if (refuge && !unit.transportId) {
      unit.pos = {...refuge};
      for (const id of unit.cargoUnitIds) state.units[id]!.pos = {...refuge};
      delete unit.march;
      delete unit.autoExplore;
      unit.fortified = false;
    } else if (!unit.transportId) {
      for (const id of unit.cargoUnitIds) delete state.units[id];
      delete state.units[unit.id];
    }
  }
}
export function resolveLoyalty(state: GameState, civId: string): SimEvent[] {
  const events: SimEvent[] = [];
  for (const city of Object.values(state.cities).sort((a, b) => a.id.localeCompare(b.id))) {
    if (city.ownerCivId !== civId || city.isCapital) continue;
    const outlook = loyaltyOutlook(state,city);
    const rival = outlook.rival;
    const before = city.loyalty;
    city.loyaltyLoss = outlook.loss;
    city.loyalty = outlook.projected;
    if (before !== city.loyalty)
      events.push({
        type: 'LOYALTY_CHANGED',
        cityId: city.id,
        loyalty: city.loyalty,
        loss: city.loyaltyLoss,
      });
    const flipTo = rival ?? state.civs.find(c => c.templateId !== 'barbarians' && c.id !== city.ownerCivId &&
      'city_' + c.templateId + '_1' === city.id && !isEliminated(state, c))?.id;
    if (city.loyalty === 0 && flipTo) {
      const recipient = state.civs.find(c => c.id === flipTo)!;
      city.ownerCivId = flipTo;
      city.isCapital = false;
      // The old garrison marches out rather than defecting with the townsfolk.
      evictGarrison(state, city, civId);
      city.loyalty = 100;
      city.loyaltyLoss = 0;
      city.productionQueue = [];
      city.productionProgress = 0;
      city.lockedTiles = [];
      delete city.caravans;
      delete city.pendingImprovements;
      recipient.culturalMilestones++;
      events.push({ type: 'CITY_FLIPPED', cityId: city.id, from: civId, to: flipTo },
        ...ensureCapital(state, flipTo), ...ensureCapital(state, civId));
    }
  }
  return events;
}
