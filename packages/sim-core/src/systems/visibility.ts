import { UNITS_BY_ID } from '@meridian/content';
import { getTileIndex, wrapX } from '../grid/iso.js';
import type { City, CivId, Civilization, GameState } from '../state/types.js';
import { pairKey, sharesCityLocations } from './diplomacy.js';

export type VisibilityState = 'UNEXPLORED' | 'EXPLORED' | 'VISIBLE';

export function hasBit(bitset: number[], index: number): boolean {
  const word = Math.floor(index / 32);
  const bit = index % 32;
  return (((bitset[word] ?? 0) >>> bit) & 1) === 1;
}

export function setBit(bitset: number[], index: number): void {
  const word = Math.floor(index / 32);
  const bit = index % 32;
  bitset[word] = (bitset[word] ?? 0) | (1 << bit);
}

export function getTileVisibility(
  civ: Civilization,
  x: number,
  y: number,
  width: number,
): VisibilityState {
  const idx = getTileIndex(x, y, width);
  if (hasBit(civ.visibleBitset, idx)) return 'VISIBLE';
  if (hasBit(civ.exploredBitset, idx)) return 'EXPLORED';
  return 'UNEXPLORED';
}

export function knowsCity(civ: Civilization, city: City, width: number): boolean {
  const i = getTileIndex(city.pos.x, city.pos.y, width);
  return city.ownerCivId === civ.id || hasBit(civ.visibleBitset, i) ||
    (hasBit(civ.exploredBitset, i) && (!city.seenBy || city.seenBy.includes(civ.id)));
}

function revealRadius(
  state: GameState,
  civ: Civilization,
  centerX: number,
  centerY: number,
  radius: number,
): void {
  const { width, height } = state.map;
  for (let dy = -radius; dy <= radius; dy++) {
    const ty = centerY + dy;
    if (ty < 0 || ty >= height) continue;
    for (let dx = -radius; dx <= radius; dx++) {
      const tx = wrapX(centerX + dx, width);
      const idx = ty * width + tx;
      setBit(civ.visibleBitset, idx);
      setBit(civ.exploredBitset, idx);
    }
  }
}

export function unitSightRadius(typeId: string, terrain: string): number {
  return (terrain === 'hills' ? 3 : 2) + (UNITS_BY_ID[typeId]!.sightBonus ?? 0);
}

export function recomputeVisibility(state: GameState, civId: CivId): void {
  const civ = state.civs.find((c) => c.id === civId);
  if (!civ) return;

  civ.visibleBitset.fill(0);
  const { width, tiles } = state.map;

  for (const unit of Object.values(state.units)) {
    if (unit.transportId || unit.ownerCivId !== civId) continue;
    const tile = tiles[getTileIndex(unit.pos.x, unit.pos.y, width)];
    const radius = unitSightRadius(unit.typeId, tile!.terrain);
    revealRadius(state, civ, unit.pos.x, unit.pos.y, radius);
  }

  for (const city of Object.values(state.cities)) {
    if (city.ownerCivId === civId) revealRadius(state, civ, city.pos.x, city.pos.y, 2);
    else {
      const pair = state.diplomacy[pairKey(city.ownerCivId, civId)];
      if (pair && sharesCityLocations(pair, state.turn)) revealRadius(state, civ, city.pos.x, city.pos.y, 0);
    }
  }

  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i]?.ownerCivId === civId) {
      setBit(civ.visibleBitset, i);
      setBit(civ.exploredBitset, i);
    }
  }
  for (const city of Object.values(state.cities)) {
    if (city.seenBy && !city.seenBy.includes(civId) && hasBit(civ.visibleBitset, getTileIndex(city.pos.x, city.pos.y, width)))
      city.seenBy = [...city.seenBy, civId];
  }
}
