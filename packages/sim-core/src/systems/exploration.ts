import { UNITS_BY_ID } from '@meridian/content';
import type { SimEvent } from '../commands/types.js';
import { getNeighbors8, getTileIndex } from '../grid/iso.js';
import type { Civilization, GameState, Tile, Unit } from '../state/types.js';
import { atWar } from './diplomacy.js';
import { moveAlongPath } from './march.js';
import { terrainCostFor, canTakeStep, crossesShore, getTileMoveCost } from './pathfinding.js';
import { hasBit, unitSightRadius } from './visibility.js';

function wouldReveal(state: GameState, civ: Civilization, scout: Unit, tile: Tile): boolean {
  const { width, height } = state.map;
  const radius = unitSightRadius(scout.typeId, tile.terrain);
  for (let y = Math.max(0, tile.y - radius); y <= Math.min(height - 1, tile.y + radius); y++) {
    for (let x = tile.x - radius; x <= tile.x + radius; x++) {
      if (!hasBit(civ.exploredBitset, getTileIndex(x, y, width))) return true;
    }
  }
  return false;
}

// Search surveyed land for the nearest place from which the scout could see new ground.
function nextExploreStep(state: GameState, civ: Civilization, scout: Unit): Tile | 'danger' | 'complete' {
  const { width, height, tiles } = state.map;
  const start = getTileIndex(scout.pos.x, scout.pos.y, width);
  const blocked = new Set<number>();
  for (const actor of [...Object.values(state.units), ...Object.values(state.cities)]) {
    const index = getTileIndex(actor.pos.x, actor.pos.y, width);
    if (actor.ownerCivId === civ.id || !hasBit(civ.visibleBitset, index)) continue;
    blocked.add(index);
    if (!atWar(state, civ.id, actor.ownerCivId)) continue;
    if ('typeId' in actor && (actor.transportId || !UNITS_BY_ID[actor.typeId]!.attack)) continue;
    for (const p of getNeighbors8(actor.pos, width, height)) blocked.add(getTileIndex(p.x, p.y, width));
  }
  if (blocked.has(start)) return 'danger';
  blocked.add(start);
  const queue = [{ index: start, first: start }];
  for (let i = 0; i < queue.length; i++) {
    const { index, first } = queue[i]!;
    for (const p of getNeighbors8(tiles[index]!, width, height)) {
      const next = getTileIndex(p.x, p.y, width);
      if (blocked.has(next)) continue;
      blocked.add(next);
      if (!hasBit(civ.exploredBitset, next)) continue;
      const tile = tiles[next]!;
      if (tile.hasBarbarianCamp) continue;
      if (getTileMoveCost(tile, UNITS_BY_ID[scout.typeId]!, civ.unlockedTechs) === null) continue;
      const firstStep = index === start ? next : first;
      if (wouldReveal(state, civ, scout, tile)) return tiles[firstStep]!;
      queue.push({ index: next, first: firstStep });
    }
  }
  return 'complete';
}

export function exploreTurn(state: GameState, scout: Unit): SimEvent[] {
  const civ = state.civs[state.activeCivIndex]!;
  const events: SimEvent[] = [];
  let first = true;
  while (scout.movesLeft > 0) {
    const step = nextExploreStep(state, civ, scout);
    if (typeof step === 'string') {
      delete scout.autoExplore;
      events.push({ type: 'AUTO_EXPLORE_CHANGED', unitId: scout.id, status: step });
      break;
    }
    const from = state.map.tiles[getTileIndex(scout.pos.x, scout.pos.y, state.map.width)]!;
    const cost = terrainCostFor(state,[scout],civ.unlockedTechs)(step,from)!;
    if (!crossesShore(UNITS_BY_ID[scout.typeId]!, from, step) && !canTakeStep(scout.movesLeft, cost, first)) break;
    const movement = moveAlongPath(state, [scout], [step], false);
    if (!movement.length) {
      delete scout.autoExplore;
      events.push({ type: 'AUTO_EXPLORE_CHANGED', unitId: scout.id, status: 'danger' });
      break;
    }
    events.push(...movement);
    first = false;
  }
  return events;
}
