import { CARAVANS, TERRAIN_BY_ID, UNITS_BY_ID, type UnitDef } from '@meridian/content';
import { railLink } from './caravans.js';
import { atWar, relation } from './diplomacy.js';
import { canShootUnit, canShootTarget, selectBestDefender, siteDefense } from './combat.js';
import { getTileVisibility } from './visibility.js';
import { isCoastEmbarked, maxMoves } from './units.js';
import { chebyshevDistance, getNeighbors8, getTileIndex, wrapX } from '../grid/iso.js';
import type { Civilization, GameState, GridCoord, Tile, Unit } from '../state/types.js';

// The movement budget uses sixths (including old saves) or a finer subdivision from content.
const moveTicks = CARAVANS.railTilesPerMove;
const roundMoves = (amount: number) => Math.round(amount * moveTicks) / moveTicks;

export function getTileMoveCost(
  tile: Tile,
  unitDef: UnitDef,
  unlockedTechs: readonly string[],
  alongRail = false,
): number | null {
  const terrainDef = TERRAIN_BY_ID[tile.terrain];
  if (unitDef.domain === 'air') return 1;
  if (tile.terrain === 'mountain' && unitDef.domain === 'land' && unitDef.crossesMountains) return unitDef.move;
  if (!terrainDef || !terrainDef.passable || terrainDef.moveCost === null) {
    return null;
  }
  if (unitDef.domain === 'land') {
    if (terrainDef.embarkTech && unlockedTechs.includes(terrainDef.embarkTech)) return terrainDef.moveCost;
    if (terrainDef.domain !== 'land') return null;
    return alongRail ? 1 / CARAVANS.railTilesPerMove : tile.hasRoad ? 0.5 : terrainDef.moveCost;
  }
  if (unitDef.domain === 'naval') {
    if (terrainDef.navalTech && !unlockedTechs.includes(terrainDef.navalTech)) return null;
    return terrainDef.domain === 'naval' ? terrainDef.moveCost : null;
  }
  return 1;
}

// A shoreline crossing spends whatever movement the land unit has left.
export function crossesShore(type: UnitDef, from: Tile, to: Tile) {
  return type.domain === 'land' && (TERRAIN_BY_ID[from.terrain]!.domain === 'naval') !==
    (TERRAIN_BY_ID[to.terrain]!.domain === 'naval');
}

// A group shares a route and can only enter terrain accessible to every member.
export function terrainCostFor(state: GameState, movers: readonly Unit[], techs: readonly string[]) {
  const types = [...new Set(movers.map(u => UNITS_BY_ID[u.typeId]!))];
  const width = state.map.width;
  return (tile: Tile, from?: Tile): number | null => {
    const rail = !!(from?.hasRailroad && tile.hasRailroad && railLink(state,getTileIndex(from.x,from.y,width),getTileIndex(tile.x,tile.y,width)));
    if (types.length === 1) return getTileMoveCost(tile,types[0]!,techs,rail);
    let cost = 0;
    for (const type of types) {
      const step = getTileMoveCost(tile, type, techs, rail);
      if (step === null) return null;
      cost = Math.max(cost, step);
    }
    return types.length ? cost : null;
  };
}

// A group order is for ready units of one movement domain on the leader's tile.
export function getMoveGroup(state: GameState, leader: Unit): Unit[] {
  if (leader.transportId || leader.resting || leader.fortified || leader.march || leader.autoExplore || leader.movesLeft <= 0) return [];
  const domain = UNITS_BY_ID[leader.typeId]?.domain;
  return Object.values(state.units).filter(u =>
    u.ownerCivId === leader.ownerCivId && u.pos.x === leader.pos.x && u.pos.y === leader.pos.y &&
    !u.transportId && !u.resting && !u.fortified && !u.march && !u.autoExplore && u.movesLeft > 0 && UNITS_BY_ID[u.typeId]?.domain === domain);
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
    UNITS_BY_ID[unit.typeId]!.domain !== 'land' ||
    getTileMoveCost(tiles[getTileIndex(x, target.y, width)]!, UNITS_BY_ID[unit.typeId]!, []) === null
  )
    return false;
  const hostile = (a: { ownerCivId: string; pos: GridCoord }) =>
    a.ownerCivId !== unit.ownerCivId && a.pos.x === x && a.pos.y === target.y;
  if (tiles[getTileIndex(x, target.y, width)]!.hasBarbarianCamp && unit.ownerCivId !== 'civ_barbarians') return false;
  return !Object.values(state.units).some(hostile) && !Object.values(state.cities).some(hostile);
}

function foreignOccupants(state: GameState, civId: string, observer?: Civilization): Map<number, string> {
  const occupied = new Map<number, string>();
  for (const actor of [...Object.values(state.units), ...Object.values(state.cities)]) {
    if (actor.ownerCivId !== civId && (!observer || getTileVisibility(observer, actor.pos.x, actor.pos.y, state.map.width) === 'VISIBLE'))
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
  observer?: Civilization,
  group?: readonly Unit[],
): { path: GridCoord[]; totalCost: number } | null {
  const unit = state.units[unitId];
  if (!unit || unit.resting) return null;
  const unitDef = UNITS_BY_ID[unit.typeId];
  if (!unitDef) return null;
  const civ = state.civs.find((c) => c.id === unit.ownerCivId);
  const unlockedTechs = civ?.unlockedTechs ?? [];

  const { width, height, tiles } = state.map;
  const foreign = foreignOccupants(state, unit.ownerCivId, observer);
  const terrainCost = terrainCostFor(state, group ?? [unit], unlockedTechs);
  const costOf = (tile: Tile, from?: Tile) => observer && getTileVisibility(observer, tile.x, tile.y, width) === 'UNEXPLORED'
    ? 1 : terrainCost(tile,from);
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
  if (costOf(targetTile) === null) return null;

  const key = (c: GridCoord) => `${c.x},${c.y}`;
  const startKey = key(start);
  const goalKey = key(target);

  // Preserve established route choices on road-only maps. Track lowers the possible cost of a step.
  const minimumStep = tiles.some(tile => tile.hasRailroad) ? 1 / CARAVANS.railTilesPerMove : 1 / 3;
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
    const from = tiles[getTileIndex(current.x, current.y, width)]!;
    for (const neighbor of getNeighbors8(current, width, height)) {
      const nKey = key(neighbor);
      const nTile = tiles[getTileIndex(neighbor.x, neighbor.y, width)]!;
      const stepCost = costOf(nTile,from);
      if (stepCost === null) continue;
      const knownCamp = nTile.hasBarbarianCamp && unit.ownerCivId !== 'civ_barbarians' &&
        (!observer || getTileVisibility(observer, neighbor.x, neighbor.y, width) !== 'UNEXPLORED');
      if (nKey !== goalKey && (knownCamp || foreign.has(getTileIndex(neighbor.x, neighbor.y, width)))) continue;

      const crossing = crossesShore(unitDef, from, nTile) &&
        (!observer || [from, nTile].every(t => getTileVisibility(observer, t.x, t.y, width) !== 'UNEXPLORED'));
      const weight = crossing ? unitDef.move : stepCost;
      const tentativeG = roundMoves(currentG + weight);
      if (tentativeG < (gScore.get(nKey) ?? Infinity)) {
        cameFrom.set(nKey, current);
        gScore.set(nKey, tentativeG);
        fScore.set(nKey, tentativeG + minimumStep * chebyshevDistance(neighbor, target, width));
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
  shot?: boolean;
}

// A fresh order can enter one adjacent costly tile with any movement left.
export const canTakeStep = (remaining: number, cost: number, first: boolean) =>
  remaining > 0 && (first || cost <= remaining);
export const spendMovement = (remaining: number, cost: number) =>
  Math.max(0, roundMoves(remaining - cost));

// One-based turn of travel per step. A spent unit starts moving on turn two.
export function routeTurns(state: GameState, movers: Unit[], path: GridCoord[]): number[] {
  if (!movers.length) return [];
  const leader = movers[0]!;
  const civ = state.civs.find(c => c.id === leader.ownerCivId)!;
  const full = Math.min(...movers.map(u => maxMoves(civ, u.typeId)));
  let remaining = Math.min(...movers.map(u => u.movesLeft));
  let first = true, turn = 1;
  const turns: number[] = [];
  const terrainCost = terrainCostFor(state, movers, civ.unlockedTechs);
  let from = state.map.tiles[getTileIndex(leader.pos.x, leader.pos.y, state.map.width)]!;
  for (const step of path) {
    const tile = state.map.tiles[getTileIndex(step.x, step.y, state.map.width)]!;
    const cost = getTileVisibility(civ, step.x, step.y, state.map.width) === 'UNEXPLORED'
      ? 1 : terrainCost(tile,from);
    if (cost === null) return [];
    const crossing = crossesShore(UNITS_BY_ID[leader.typeId]!, from, tile) &&
      [from, tile].every(t => getTileVisibility(civ, t.x, t.y, state.map.width) !== 'UNEXPLORED');
    if (!canTakeStep(remaining, crossing ? 0 : cost, first)) {
      turn++;
      remaining = full;
    }
    turns.push(turn);
    remaining = crossing ? 0 : spendMovement(remaining, cost);
    from = tile;
    first = false;
  }
  return turns;
}

/** A surprise declaration requires a visible target the unit can strike from its current tile. */
export function surpriseWarTarget(state: GameState, unit: Unit, pos: GridCoord): string | undefined {
  const type = UNITS_BY_ID[unit.typeId]!;
  if (!type.attack || unit.movesLeft <= 0 || unit.transportId || unit.resting || isCoastEmbarked(state, unit)) return;
  const distance = chebyshevDistance(unit.pos, pos, state.map.width);
  if (!distance || distance > (type.rangedShot?.range ?? 1)) return;
  const civ = state.civs.find(c => c.id === unit.ownerCivId)!;
  if (getTileVisibility(civ, pos.x, pos.y, state.map.width) !== 'VISIBLE') return;
  const tile = state.map.tiles[getTileIndex(pos.x, pos.y, state.map.width)];
  if (!tile || (!type.rangedShot && (getTileMoveCost(tile, type, civ.unlockedTechs) === null ||
      (type.domain === 'land' && TERRAIN_BY_ID[tile.terrain]!.domain === 'naval')))) return;
  const defender = selectBestDefender(state, pos, civ.id, unit);
  const site = siteDefense(state, tile);
  const owner = defender?.ownerCivId ?? site?.owner;
  if (owner && owner !== civ.id && !atWar(state, civ.id, owner) && relation(state, civ.id, owner).met &&
      (!type.rangedShot || defender || site?.hp)) return owner;
}

export function getReachableTiles(state: GameState, unitId: string, group?: readonly Unit[]): Map<string, ReachableTile> {
  const result = new Map<string, ReachableTile>();
  const unit = state.units[unitId];
  if (!unit || unit.transportId || unit.resting || unit.movesLeft <= 0) return result;

  const unitDef = UNITS_BY_ID[unit.typeId];
  if (!unitDef) return result;
  const civ = state.civs.find((c) => c.id === unit.ownerCivId);
  const unlockedTechs = civ?.unlockedTechs ?? [];
  const movement = group ? Math.min(...group.map(u => u.movesLeft)) : unit.movesLeft;
  const terrainCost = terrainCostFor(state, group ?? [unit], unlockedTechs);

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
    const from = tiles[getTileIndex(current.coord.x, current.coord.y, width)]!;

    for (const neighbor of getNeighbors8(current.coord, width, height)) {
      const nKey = key(neighbor);
      const nTile = tiles[getTileIndex(neighbor.x, neighbor.y, width)]!;
      const crossing = crossesShore(unitDef, from, nTile);
      const stepCost = terrainCost(nTile,from);
      if (stepCost === null) continue;

      const owner = foreign.get(getTileIndex(neighbor.x, neighbor.y, width)) ??
        (nTile.hasBarbarianCamp && unit.ownerCivId !== 'civ_barbarians' ? 'civ_barbarians' : undefined);
      if (owner) {
        if (
          !group && unitDef.attack > 0 &&
          !unitDef.rangedShot && !(unitDef.domain === 'land' &&
            (TERRAIN_BY_ID[from.terrain]!.domain === 'naval' || TERRAIN_BY_ID[nTile.terrain]!.domain === 'naval')) &&
          current.cost < unit.movesLeft &&
          atWar(state, unit.ownerCivId, owner) &&
          !result.has(nKey)
        ) {
          result.set(nKey, { coord: neighbor, cost: current.cost + 1, isAttackTarget: true });
        }
        continue;
      }

      const nextCost = crossing ? movement : roundMoves(current.cost + stepCost);
      const canStep = nextCost <= movement || (current.cost === 0 && movement > 0);
      if (!canStep) continue;

      if (nextCost < (bestCost.get(nKey) ?? Infinity)) {
        bestCost.set(nKey, nextCost);
        result.set(nKey, { coord: neighbor, cost: nextCost, isAttackTarget: false });
        if (nextCost < movement) {
          queue.push({ coord: neighbor, cost: nextCost });
        }
      }
    }
  }

  if (!group && unitDef.rangedShot) {
    const range = unitDef.rangedShot.range;
    for (let y = Math.max(0, start.y - range); y <= Math.min(height - 1, start.y + range); y++) {
      for (let dx = -range; dx <= range; dx++) {
        const x = wrapX(start.x + dx, width);
        const tile = tiles[getTileIndex(x, y, width)]!;
        const site = siteDefense(state, tile);
        if (site && site.hp > 0 && canShootTarget(state, unit, tile, site.owner))
          result.set(key(tile), {coord:{x,y}, cost:1, isAttackTarget:true, shot:true});
      }
    }
    for (const enemy of Object.values(state.units)) {
      if (canShootUnit(state, unit, enemy)) result.set(key(enemy.pos), {coord:enemy.pos, cost:1, isAttackTarget:true, shot:true});
    }
  }
  return result;
}
