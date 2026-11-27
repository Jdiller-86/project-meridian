import {
  buildingBonus,
  CIVS_BY_ID,
  RESOURCES_BY_ID,
  TERRAIN_BY_ID,
  UNITS_BY_ID,
} from '@meridian/content';
import type { SimEvent } from '../commands/types.js';
import { getNeighbors8, getTileIndex, wrapX } from '../grid/iso.js';
import type { City, GameState } from '../state/types.js';
import { availableResource, pairKey, relation } from './diplomacy.js';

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
export function cultureOutput(state: GameState, city: City): number {
  const civ = state.civs.find((c) => c.id === city.ownerCivId)!;
  const capital = city.isCapital
    ? 1 + (CIVS_BY_ID[civ.templateId]?.effects.capitalCulture ?? 0)
    : 0;
  const effects = CIVS_BY_ID[civ.templateId]?.effects;
  const temples = city.buildings.filter((b) => b === 'temple' || b === 'cathedral').length;
  return (
    capital +
    (civ.era >= 3 ? temples * (effects?.templeCulture ?? 0) : 0) +
    (city.wonders?.length ?? 0) *
      (1 + (civ.era === 4 ? (effects?.wonderCultureMultiplier ?? 0) : 0)) +
    buildingBonus(city.buildings, 'culturePerTurn')
  );
}

// One multi-source breadth-first search per empire. The first predecessor leads
// to the closest accessible city; foreign territory cannot carry a supply line.
function connectResources(state: GameState, cities: City[]): void {
  const { width, height, tiles } = state.map;
  for (const civ of state.civs) {
    civ.resources = {};
    const targets = new Set<number>();
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i]!;
      if (t.ownerCivId !== civ.id || !t.resource) continue;
      const def = RESOURCES_BY_ID[t.resource]!;
      if (
        def.category !== 'bonus' &&
        (!def.revealTech || civ.unlockedTechs.includes(def.revealTech))
      )
        targets.add(i);
    }
    if (!targets.size) continue;
    const queue = cities
      .filter((c) => c.ownerCivId === civ.id)
      .map((c) => getTileIndex(c.pos.x, c.pos.y, width));
    const parent = new Int32Array(tiles.length).fill(-1);
    const links = new Uint8Array(tiles.length);
    for (const i of queue) parent[i] = i;
    for (let head = 0; head < queue.length && targets.size; head++) {
      const i = queue[head]!,
        t = tiles[i]!;
      if (targets.delete(i)) {
        t.connectedResource = true;
        const id = t.resource!;
        civ.resources[id] = (civ.resources[id] ?? 0) + 1;
        let node = i;
        tiles[node]!.hasRoad = true;
        while (parent[node] !== node) {
          const prev = parent[node]!,
            dir = links[node]!;
          tiles[node]!.roadLinks = (tiles[node]!.roadLinks ?? 0) | (1 << (dir + 4) % 8);
          tiles[prev]!.roadLinks = (tiles[prev]!.roadLinks ?? 0) | (1 << dir);
          tiles[prev]!.hasRoad = true;
          node = prev;
        }
      }
      if (TERRAIN_BY_ID[t.terrain]?.domain !== 'land') continue;
      for (const [dir, [dx, dy]] of ROAD_DIRECTIONS.entries()) {
        const y = t.y + dy;
        if (y < 0 || y >= height) continue;
        const n = getTileIndex(t.x + dx, y, width),
          next = tiles[n]!;
        if (
          parent[n] !== -1 ||
          (next.ownerCivId && next.ownerCivId !== civ.id) ||
          (TERRAIN_BY_ID[next.terrain]?.domain !== 'land' && !targets.has(n))
        )
          continue;
        parent[n] = i;
        links[n] = dir;
        queue.push(n);
      }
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
    t.hasRoad = false;
    t.roadLinks = 0;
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
  const railOwners = new Set(
    state.civs
      .filter(
        (c) => c.unlockedTechs.includes('railroads') && availableResource(state, c.id, 'coal') > 0,
      )
      .map((c) => c.id),
  );
  for (const tile of tiles)
    tile.hasRailroad = tile.hasRoad && railOwners.has(tile.ownerCivId ?? '');
}
export function resolveLoyalty(state: GameState, civId: string): SimEvent[] {
  const events: SimEvent[] = [];
  const outputs = new Map<string, number>();
  for (const city of Object.values(state.cities))
    outputs.set(city.ownerCivId, (outputs.get(city.ownerCivId) ?? 0) + cultureOutput(state, city));
  for (const city of Object.values(state.cities).sort((a, b) => a.id.localeCompare(b.id))) {
    if (city.ownerCivId !== civId || city.isCapital) continue;
    const counts = new Map<string, number>();
    for (const n of getNeighbors8(city.pos, state.map.width, state.map.height)) {
      const owner = state.map.tiles[getTileIndex(n.x, n.y, state.map.width)]!.ownerCivId;
      if (owner && owner !== civId) counts.set(owner, (counts.get(owner) ?? 0) + 1);
    }
    const rival = [...counts]
      .filter(([, n]) => n >= 4)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    const garrison = Object.values(state.units).filter(
      (u) =>
        u.pos.x === city.pos.x &&
        u.pos.y === city.pos.y &&
        u.ownerCivId === civId &&
        UNITS_BY_ID[u.typeId]!.attack > 0,
    ).length;
    const loss = rival
      ? Math.ceil(((outputs.get(rival) ?? 0) - (outputs.get(civId) ?? 0)) * 0.5) - 4 * garrison
      : 0;
    const before = city.loyalty;
    city.loyaltyLoss = Math.max(
      0,
      Math.min(15, loss) - buildingBonus(city.buildings, 'loyaltyPerTurn'),
    );
    city.loyalty = Math.max(
      0,
      Math.min(
        100,
        before +
          (loss > 0 ? -city.loyaltyLoss : 10 + buildingBonus(city.buildings, 'loyaltyPerTurn')),
      ),
    );
    if (before !== city.loyalty)
      events.push({
        type: 'LOYALTY_CHANGED',
        cityId: city.id,
        loyalty: city.loyalty,
        loss: city.loyaltyLoss,
      });
    if (city.loyalty === 0 && rival) {
      // The local garrison changes allegiance with the city, preserving peaceful stacks.
      for (const unit of Object.values(state.units)) {
        if (unit.ownerCivId === civId && unit.pos.x === city.pos.x && unit.pos.y === city.pos.y)
          unit.ownerCivId = rival;
      }
      const recipient = state.civs.find(c => c.id === rival)!;
      city.ownerCivId = rival;
      city.isCapital = city.id === 'city_' + recipient.templateId + '_1';
      city.loyalty = 100;
      city.loyaltyLoss = 0;
      recipient.culturalMilestones++;
      events.push({ type: 'CITY_FLIPPED', cityId: city.id, from: civId, to: rival });
    }
  }
  return events;
}
