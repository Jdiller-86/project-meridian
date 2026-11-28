import { TERRAIN_BY_ID, UNITS_BY_ID, type UnitDef } from '@meridian/content';
import { atWar } from './diplomacy.js';
import { chebyshevDistance, getNeighbors8, getTileIndex, wrapX } from '../grid/iso.js';
import type { Civilization, GameState, GridCoord, Tile, Unit } from '../state/types.js';

export function getTileMoveCost(
  tile: Tile,
  unitDef: UnitDef,
  unlockedTechs: readonly string[],
): number | null {
  const terrainDef = TERRAIN_BY_ID[tile.terrain];
  if (unitDef.domain === 'air') return 1;
  if (!terrainDef || !terrainDef.passable || terrainDef.moveCost === null) {
    return null;
  }
  if (unitDef.domain === 'land') {
    if (terrainDef.domain !== 'land') return null;
    return tile.hasRailroad ? 1 / 3 : tile.hasRoad ? 0.5 : terrainDef.moveCost;
  }
  if (unitDef.domain === 'naval') {
    if (tile.terrain === 'coast') return terrainDef.moveCost;
    if (tile.terrain === 'ocean' && unlockedTechs.includes('navigation')) {
      return terrainDef.moveCost;
    }
    return null;
  }
  return 1;
}

// A group order is for ready units of one movement domain on the leader's tile.
export function getMoveGroup(state: GameState, leader: Unit): Unit[] {
  if (leader.transportId || leader.resting || leader.fortified || leader.movesLeft <= 0) return [];
  const domain = UNITS_BY_ID[leader.typeId]?.domain;
  return Object.values(state.units).filter(u =>
    u.ownerCivId === leader.ownerCivId && u.pos.x === leader.pos.x && u.pos.y === leader.pos.y &&
    !u.transportId && !u.resting && !u.fortified && u.movesLeft > 0 && UNITS_BY_ID[u.typeId]?.domain === domain);
}

export function canEmbark(state: GameState, unit: Unit, ship: Unit): boolean {
  return (
    !unit.transportId && !unit.resting &&
    unit.movesLeft > 0 &&
    ship.ownerCivId === unit.ownerCivId &&
    UNITS_BY_ID[unit.typeId]?.domain === 'land' &&
    ship.cargoUnitIds.length < (UNITS_BY_ID[ship.typeId]?.cargoCapacity ?? 0) &&
    chebyshevDistance(unit.pos, ship.pos, state.map.width) <= 1
  );
}

export function canDisembark(state: GameState, unit: Unit, target: GridCoord): boolean {
  const ship = unit.transportId && state.units[unit.transportId];
  const { width, height, tiles } = state.map;
  if (
    !ship ||
    !Number.isInteger(target.x) ||
    !Number.isInteger(target.y) ||
    target.y < 0 ||
    target.y >= height
  )
    return false;
  const x = wrapX(target.x, width);
  if (
    chebyshevDistance(ship.pos, { x, y: target.y }, width) > 1 ||
    TERRAIN_BY_ID[tiles[getTileIndex(x, target.y, width)]!.terrain]?.domain !== 'land'
  )
    return false;
  const hostile = (a: { ownerCivId: string; pos: GridCoord }) =>
    a.ownerCivId !== unit.ownerCivId && a.pos.x === x && a.pos.y === target.y;
  return !Object.values(state.units).some(hostile) && !Object.values(state.cities).some(hostile);
}

function foreignOccupants(state: GameState, civId: string): Map<number, string> {
  const occupied = new Map<number, string>();
  for (const actor of [...Object.values(state.units), ...Object.values(state.cities)]) {
    if (actor.ownerCivId !== civId)
      occupied.set(getTileIndex(actor.pos.x, actor.pos.y, state.map.width), actor.ownerCivId);
  }
  return occupied;
}

export function findShipLaunch(state: GameState, origin: GridCoord, ship: UnitDef, civ: Civilization, recoverInland = false): GridCoord | undefined {
  const { width, height, tiles } = state.map;
  const occupied = foreignOccupants(state, civ.id);
  const canLaunch = (tile: Tile) => getTileMoveCost(tile, ship, civ.unlockedTechs) !== null &&
    !occupied.has(getTileIndex(tile.x, tile.y, width));
  const shore = getNeighbors8(origin, width, height).find(p => canLaunch(tiles[getTileIndex(p.x, p.y, width)]!));
  if (shore || !recoverInland) return shore;

  // Older saves can have a ship ashore with every adjacent berth occupied.
  let nearest: GridCoord | undefined;
  let distance = Infinity;
  for (const tile of tiles) {
    const d = chebyshevDistance(origin, tile, width);
    if (d < distance && canLaunch(tile)) {
      nearest = { x: tile.x, y: tile.y };
      distance = d;
    }
  }
  return nearest;
}

export function findPath(
  state: GameState,
  unitId: string,
  goal: GridCoord,
): { path: GridCoord[]; totalCost: number } | null {
  const unit = state.units[unitId];
  if (!unit || unit.resting) return null;
  const unitDef = UNITS_BY_ID[unit.typeId];
  if (!unitDef) return null;
  const civ = state.civs.find((c) => c.id === unit.ownerCivId);
  const unlockedTechs = civ?.unlockedTechs ?? [];

  const { width, height, tiles } = state.map;
  const foreign = foreignOccupants(state, unit.ownerCivId);
  const start = { x: wrapX(unit.pos.x, width), y: unit.pos.y };
  const target = { x: wrapX(goal.x, width), y: goal.y };

  if (
    !Number.isInteger(target.x) ||
    !Number.isInteger(target.y) ||
    target.y < 0 ||
    target.y >= height
  )
    return null;
  if (start.x === target.x && start.y === target.y) return { path: [], totalCost: 0 };

  const targetTile = tiles[getTileIndex(target.x, target.y, width)]!;
  if (getTileMoveCost(targetTile, unitDef, unlockedTechs) === null) return null;

  const key = (c: GridCoord) => `${c.x},${c.y}`;
  const startKey = key(start);
  const goalKey = key(target);

  const open: GridCoord[] = [start];
  const cameFrom = new Map<string, GridCoord>();
  const gScore = new Map<string, number>([[startKey, 0]]);
  const fScore = new Map<string, number>([[startKey, chebyshevDistance(start, target, width)]]);

  while (open.length > 0) {
    let bestIdx = 0;
    let bestF = fScore.get(key(open[0]!)) ?? Infinity;
    for (let i = 1; i < open.length; i++) {
      const f = fScore.get(key(open[i]!)) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        bestIdx = i;
      }
    }

    const current = open.splice(bestIdx, 1)[0]!;
    const currentKey = key(current);
    if (currentKey === goalKey) {
      const path: GridCoord[] = [];
      let curr: GridCoord | undefined = current;
      while (curr && key(curr) !== startKey) {
        path.unshift(curr);
        curr = cameFrom.get(key(curr));
      }
      return { path, totalCost: gScore.get(goalKey) ?? 0 };
    }

    const currentG = gScore.get(currentKey) ?? Infinity;
    for (const neighbor of getNeighbors8(current, width, height)) {
      const nKey = key(neighbor);
      const nTile = tiles[getTileIndex(neighbor.x, neighbor.y, width)]!;
      const stepCost = getTileMoveCost(nTile, unitDef, unlockedTechs);
      if (stepCost === null) continue;
      if (nKey !== goalKey && foreign.has(getTileIndex(neighbor.x, neighbor.y, width))) continue;

      const tentativeG = Math.round((currentG + stepCost) * 6) / 6;
      if (tentativeG < (gScore.get(nKey) ?? Infinity)) {
        cameFrom.set(nKey, current);
        gScore.set(nKey, tentativeG);
        fScore.set(nKey, tentativeG + (1 / 3) * chebyshevDistance(neighbor, target, width));
        if (!open.some((o) => o.x === neighbor.x && o.y === neighbor.y)) {
          open.push(neighbor);
        }
      }
    }
  }

  return null;
}

export interface ReachableTile {
  coord: GridCoord;
  cost: number;
  isAttackTarget: boolean;
}

export function getReachableTiles(state: GameState, unitId: string): Map<string, ReachableTile> {
  const result = new Map<string, ReachableTile>();
  const unit = state.units[unitId];
  if (!unit || unit.resting || unit.movesLeft <= 0) return result;

  const unitDef = UNITS_BY_ID[unit.typeId];
  if (!unitDef) return result;
  const civ = state.civs.find((c) => c.id === unit.ownerCivId);
  const unlockedTechs = civ?.unlockedTechs ?? [];

  const { width, height, tiles } = state.map;
  const foreign = foreignOccupants(state, unit.ownerCivId);
  const start = { x: wrapX(unit.pos.x, width), y: unit.pos.y };
  const key = (c: GridCoord) => `${c.x},${c.y}`;

  const bestCost = new Map<string, number>([[key(start), 0]]);
  const queue: Array<{ coord: GridCoord; cost: number }> = [{ coord: start, cost: 0 }];

  while (queue.length > 0) {
    queue.sort((a, b) => a.cost - b.cost);
    const current = queue.shift()!;
    const currentKey = key(current.coord);
    if (current.cost > (bestCost.get(currentKey) ?? Infinity)) continue;

    for (const neighbor of getNeighbors8(current.coord, width, height)) {
      const nKey = key(neighbor);
      const nTile = tiles[getTileIndex(neighbor.x, neighbor.y, width)]!;
      const stepCost = getTileMoveCost(nTile, unitDef, unlockedTechs);
      if (stepCost === null) continue;

      const owner = foreign.get(getTileIndex(neighbor.x, neighbor.y, width));
      if (owner) {
        if (
          unitDef.attack > 0 &&
          current.cost < unit.movesLeft &&
          atWar(state, unit.ownerCivId, owner) &&
          !result.has(nKey)
        ) {
          result.set(nKey, { coord: neighbor, cost: current.cost + 1, isAttackTarget: true });
        }
        continue;
      }

      const nextCost = Math.round((current.cost + stepCost) * 6) / 6;
      const canStep = nextCost <= unit.movesLeft || (current.cost === 0 && unit.movesLeft > 0);
      if (!canStep) continue;

      if (nextCost < (bestCost.get(nKey) ?? Infinity)) {
        bestCost.set(nKey, nextCost);
        result.set(nKey, { coord: neighbor, cost: nextCost, isAttackTarget: false });
        if (nextCost < unit.movesLeft) {
          queue.push({ coord: neighbor, cost: nextCost });
        }
      }
    }
  }

  return result;
}
