import { UNITS_BY_ID } from '@meridian/content';
import type { SimEvent } from '../commands/types.js';
import { chebyshevDistance, getTileIndex, wrapX } from '../grid/iso.js';
import type { GameState, GridCoord, Unit } from '../state/types.js';
import { updateContacts } from './diplomacy.js';
import { visitSite } from './discoveries.js';
import {
  canSwapUnits,
  canTakeStep,
  crossesShore,
  friendlyCombatAt,
  getTileMoveCost,
  hasCityAt,
  isCombatUnit,
  spendMovement,
  terrainCostFor,
} from './pathfinding.js';
import { recomputeVisibility } from './visibility.js';

export function validMarchPath(state: GameState, start: GridCoord, path: GridCoord[]): boolean {
  if (!Array.isArray(path) || !path.length || path.length > state.map.tiles.length) return false;
  const {width, height} = state.map;
  return path.every((p, i) => p && Number.isInteger(p.x) && p.x >= 0 && p.x < width &&
    Number.isInteger(p.y) && p.y >= 0 && p.y < height && chebyshevDistance(i ? path[i-1]! : start, p, width) === 1);
}

export function moveAlongPath(state: GameState, movers: Unit[], path: GridCoord[], queue: boolean, continuing = false): SimEvent[] {
  const leader = movers[0]!;
  const civ = state.civs.find(c => c.id === leader.ownerCivId)!;
  const {width, height} = state.map;
  const from = {...leader.pos};
  // 1-click swap between two adjacent friendly combat units in the open field.
  if (movers.length === 1 && path.length === 1) {
    const partner = canSwapUnits(state, leader, path[0]!);
    if (partner) {
      const target = { x: wrapX(path[0]!.x, width), y: path[0]!.y };
      const fromTile = state.map.tiles[getTileIndex(from.x, from.y, width)]!;
      const toTile = state.map.tiles[getTileIndex(target.x, target.y, width)]!;
      const leaderDef = UNITS_BY_ID[leader.typeId]!;
      const partnerDef = UNITS_BY_ID[partner.typeId]!;
      const leaderCost = getTileMoveCost(toTile, leaderDef, civ.unlockedTechs)!;
      const partnerCost = getTileMoveCost(fromTile, partnerDef, civ.unlockedTechs)!;
      leader.pos = { ...target };
      partner.pos = { ...from };
      leader.movesLeft = crossesShore(leaderDef, fromTile, toTile) ? 0 : spendMovement(leader.movesLeft, leaderCost);
      partner.movesLeft = crossesShore(partnerDef, toTile, fromTile) ? 0 : spendMovement(partner.movesLeft, partnerCost);
      leader.fortified = false;
      partner.fortified = false;
      delete leader.march;
      delete partner.march;
      for (const id of leader.cargoUnitIds) state.units[id]!.pos = { ...target };
      for (const id of partner.cargoUnitIds) state.units[id]!.pos = { ...from };
      recomputeVisibility(state, civ.id);
      updateContacts(state);
      return [
        { type: 'UNIT_MOVED', unitId: leader.id, from, to: { ...target }, path: [{ ...target }] },
        { type: 'UNIT_MOVED', unitId: partner.id, from: target, to: { ...from }, path: [{ ...from }] },
        { type: 'FOG_UPDATED', civId: civ.id },
      ];
    }
  }
  const combatMovers = movers.filter((u) => isCombatUnit(u.typeId));
  const moverIds = new Set(movers.map((u) => u.id));
  const isBlockedFieldStop = (x: number, y: number) =>
    combatMovers.length > 0 &&
    !hasCityAt(state, x, y) &&
    (combatMovers.length > 1 || !!friendlyCombatAt(state, civ.id, x, y, moverIds));
  const traversed: GridCoord[] = [];
  const events: SimEvent[] = [];
  let blocked = false;
  const terrainCost = terrainCostFor(state, movers, civ.unlockedTechs);
  for (let i = 0; i < path.length; i++) {
    const step = path[i]!;
    const remaining = Math.min(...movers.map(u => u.movesLeft));
    if (remaining <= 0) break;
    const x = wrapX(step.x, width), y = step.y;
    if (!Number.isInteger(x) || !Number.isInteger(y) || y < 0 || y >= height ||
        chebyshevDistance(leader.pos, {x,y}, width) !== 1) { blocked = true; break; }
    const tile = state.map.tiles[getTileIndex(x,y,width)]!;
    const fromTile = state.map.tiles[getTileIndex(leader.pos.x, leader.pos.y, width)]!;
    const cost = terrainCost(tile,fromTile);
    const crossing = crossesShore(UNITS_BY_ID[leader.typeId]!, fromTile, tile);
    if (cost !== null && !crossing && !canTakeStep(remaining, cost, !traversed.length)) break;
    if (cost === null || (tile.hasBarbarianCamp && civ.id !== 'civ_barbarians') || [...Object.values(state.units), ...Object.values(state.cities)].some(
      actor => actor.ownerCivId !== civ.id && actor.pos.x === x && actor.pos.y === y)) {
      blocked = true;
      break;
    }
    // Field 1UPT: combat units can pass through friendly units, but cannot end a leg on an occupied field tile.
    const nextRemaining = crossing ? 0 : spendMovement(remaining, cost);
    const canContinuePast = (() => {
      if (i + 1 >= path.length || nextRemaining <= 0) return false;
      let rem = nextRemaining;
      let prevTile = tile;
      for (let j = i + 1; j < path.length && rem > 0; j++) {
        const next = path[j]!;
        const nx = wrapX(next.x, width), ny = next.y;
        if (!Number.isInteger(nx) || !Number.isInteger(ny) || ny < 0 || ny >= height) return false;
        const nextTile = state.map.tiles[getTileIndex(nx, ny, width)]!;
        const nextCost = terrainCost(nextTile, prevTile);
        const nextCross = crossesShore(UNITS_BY_ID[leader.typeId]!, prevTile, nextTile);
        if (nextCost === null || (!nextCross && !canTakeStep(rem, nextCost, false))) return false;
        if ((nextTile.hasBarbarianCamp && civ.id !== 'civ_barbarians') || [...Object.values(state.units), ...Object.values(state.cities)].some(
          actor => actor.ownerCivId !== civ.id && actor.pos.x === nx && actor.pos.y === ny)) return false;
        if (!isBlockedFieldStop(nx, ny)) return true;
        rem = nextCross ? 0 : spendMovement(rem, nextCost);
        prevTile = nextTile;
      }
      return false;
    })();
    if (!canContinuePast && isBlockedFieldStop(x, y)) {
      // On a multi-turn march, pause before an intermediate friendly unit instead of cancelling the whole order.
      if (!queue || i === path.length - 1) blocked = true;
      break;
    }
    traversed.push({x,y});
    for (const mover of movers) {
      mover.pos = {x,y};
      mover.movesLeft = crossing ? 0 : spendMovement(mover.movesLeft, cost);
      mover.fortified = false;
      for (const id of mover.cargoUnitIds) state.units[id]!.pos = {x,y};
    }
    recomputeVisibility(state, civ.id);
    updateContacts(state);
    events.push(...visitSite(state, leader, tile));
  }
  if (!traversed.length && !continuing && (blocked || !queue)) return [];
  const rest = queue && !blocked ? path.slice(traversed.length).map(p => ({...p})) : [];
  const group = movers.length > 1 ? JSON.stringify(movers.map(u => u.id).sort()) : undefined;
  for (const mover of movers) {
    if (rest.length) {
      mover.march = {path: rest, group};
      mover.fortified = false;
    } else delete mover.march;
    if (traversed.length) events.push({type:'UNIT_MOVED', unitId:mover.id, from, to:{...mover.pos}, path:traversed});
  }
  if (traversed.length) events.push({type:'FOG_UPDATED', civId:civ.id});
  if (queue) {
    const status = blocked ? 'blocked' : rest.length ? 'queued' : 'arrived';
    // Announce the initial order and its outcome, not every intermediate leg.
    if (blocked || (continuing ? !rest.length : rest.length > 0))
      events.push({type:'MOVE_ORDER_CHANGED', unitId:leader.id, status});
  }
  return events;
}

export function resumeMarches(state: GameState): SimEvent[] {
  const orders = new Map<string, Unit[]>();
  for (const unit of Object.values(state.units)) {
    if (unit.ownerCivId !== state.civs[state.activeCivIndex]!.id || !unit.march) continue;
    const key = unit.march.group === undefined ? 'unit:' + unit.id : 'group:' + unit.march.group;
    const group = orders.get(key) ?? [];
    group.push(unit);
    orders.set(key, group);
  }
  const events: SimEvent[] = [];
  for (const movers of orders.values()) events.push(...moveAlongPath(state, movers, movers[0]!.march!.path, true, true));
  return events;
}
