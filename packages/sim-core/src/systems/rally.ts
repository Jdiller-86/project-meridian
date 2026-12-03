import type { GameState, GridCoord, Unit } from '../state/types.js';
import type { SimEvent } from '../commands/types.js';
import { getNeighbors8, getTileIndex } from '../grid/iso.js';
import { findPath, friendlyCombatAt, hasCityAt, isCombatUnit } from './pathfinding.js';
import { getTileVisibility, knowsCity } from './visibility.js';
import { moveAlongPath } from './march.js';

export function canRally(unit: Unit) {
  return !unit.transportId && !unit.resting && !unit.skippedMoves;
}

// Plan from the player's chart. An order to a foreign city stages outside it.
export function rallyUnits(state: GameState, ids: string[], target: GridCoord): SimEvent[] {
  const civ = state.civs[state.activeCivIndex]!;
  const {width, height, tiles} = state.map;
  const index = (p: GridCoord) => getTileIndex(p.x, p.y, width);
  const occupied = new Set<number>();
  for (const city of Object.values(state.cities))
    if (city.ownerCivId !== civ.id && knowsCity(civ, city, width)) occupied.add(index(city.pos));
  for (const unit of Object.values(state.units))
    if (unit.ownerCivId !== civ.id && getTileVisibility(civ, unit.pos.x, unit.pos.y, width) === 'VISIBLE')
      occupied.add(index(unit.pos));
  for (const tile of tiles)
    if (tile.hasBarbarianCamp && getTileVisibility(civ, tile.x, tile.y, width) !== 'UNEXPLORED') occupied.add(index(tile));
  const cityTarget = Object.values(state.cities).some(city => index(city.pos) === index(target) && knowsCity(civ, city, width));
  const staging = occupied.has(index(target));
  const result: Extract<SimEvent, {type:'RALLY_ORDERED'}> = {type:'RALLY_ORDERED',target, moving:[],arrived:[],blocked:[]};
  const events: SimEvent[] = [];
  const claimed = new Set<number>();
  for (const id of ids) {
    const unit = state.units[id]!;
    if (!canRally(unit)) { result.blocked.push(id); continue; }
    const fieldCombat = isCombatUnit(unit.typeId) && !hasCityAt(state, target.x, target.y);
    const exclude = new Set([unit.id]);
    const targetTaken = fieldCombat && (claimed.has(index(target)) || !!friendlyCombatAt(state, civ.id, target.x, target.y, exclude));
    let path = findPath(state, id, target, civ)?.path;
    let dest = target;
    if (targetTaken && path) {
      const openNeighbor = getNeighbors8(target, width, height)
        .filter(p => !occupied.has(index(p)) && !claimed.has(index(p)) && !friendlyCombatAt(state, civ.id, p.x, p.y, exclude))
        .map(p => ({ p, route: findPath(state, id, p, civ) }))
        .filter((x): x is { p: GridCoord; route: NonNullable<ReturnType<typeof findPath>> } => x.route !== null)
        .sort((a, b) => a.route.totalCost - b.route.totalCost)[0];
      if (openNeighbor) {
        dest = openNeighbor.p;
        path = openNeighbor.route.path;
      }
    }
    if (staging || (!path && cityTarget)) {
      if (path) path = path.slice(0, -1);
      else {
        // A ship can stage offshore even when it cannot enter the city tile.
        const approaches = getNeighbors8(target, width, height)
          .filter(p => !occupied.has(index(p))).map(p => findPath(state, id, p, civ))
          .filter(p => p !== null).sort((a,b) => a.totalCost - b.totalCost);
        path = approaches[0]?.path;
      }
    }
    if (!path) { result.blocked.push(id); continue; }
    if (path.length) {
      const leg = moveAlongPath(state, [unit], path, true);
      events.push(...leg);
      if (!leg.length || leg.some(e => e.type === 'MOVE_ORDER_CHANGED' && e.status === 'blocked')) {
        result.blocked.push(id);
        if (leg.length) delete unit.autoExplore;
        continue;
      }
    } else delete unit.march;
    if (fieldCombat) claimed.add(index(dest));
    delete unit.autoExplore;
    (unit.march ? result.moving : result.arrived).push(id);
  }
  return [...events, result];
}
