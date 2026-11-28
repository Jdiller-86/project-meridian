import { expect, it } from 'vitest';
import {applyCommand, findPath, getTileIndex, restoreGameState, routeTurns, type GameState} from '../src/index.js';
import {established} from './established.js';

function road() {
  const s = established(2026);
  const unit = s.units.unit_rome_warrior_1!;
  unit.pos = {x:s.map.width - 1, y:8};
  const path = [0,1,2,3,4].map(x => ({x,y:8}));
  for (const p of path) {
    Object.assign(s.map.tiles[getTileIndex(p.x,p.y,s.map.width)]!, {terrain:'plains', hasRoad:true,
      hasRailroad:false, hasVillage:false, hasBarbarianCamp:false, hasRuins:false});
  }
  s.civs[0]!.exploredBitset.fill(-1);
  // Unsettled civilizations leave this fixture's road network intact between turns.
  s.cities = {};
  s.units = {[unit.id]:unit};
  for (const civ of s.civs.filter(c => c.templateId !== 'barbarians')) {
    const id = civ.id + '_settler';
    s.units[id] = {...unit,id,typeId:'settler',ownerCivId:civ.id,pos:{x:8,y:12}};
  }
  return {s,unit,path};
}
function nextTurn(start: GameState) {
  let s = start;
  do {
    s = applyCommand(s,{type:'END_TURN', civId:s.civs[s.activeCivIndex]!.id}).nextState;
  } while (s.activeCivIndex !== start.activeCivIndex);
  return s;
}

it('uses remaining movement, roads and costly first steps for both the ETA and saved journey', () => {
  const {s,unit,path} = road();
  unit.movesLeft = 1;
  Object.assign(s.map.tiles[8*s.map.width + 1]!, {terrain:'forest', hasRoad:false});
  expect(routeTurns(s,[unit],path)).toEqual([1,2,3,3,4]);
  let state = applyCommand(s,{type:'MOVE_UNIT',unitId:unit.id,path,queue:true}).nextState;
  expect(state.units[unit.id]!.pos).toEqual(path[0]);
  expect(state.units[unit.id]!.march?.path).toEqual(path.slice(1));
  expect(unit.march).toBeUndefined();
  state = restoreGameState(JSON.parse(JSON.stringify(state)));
  for (const i of [1,3,4]) {
    state = nextTurn(state);
    expect(state.units[unit.id]!.pos).toEqual(path[i]);
  }
  expect(state.units[unit.id]!.march).toBeUndefined();
});

it('can queue without movement, replace or cancel the order, and stops before a new occupant', () => {
  const {s,unit,path} = road();
  unit.movesLeft = 0;
  expect(routeTurns(s,[unit],path)).toEqual([2,2,3,3,4]);
  const order = {type:'MOVE_UNIT' as const,unitId:unit.id,queue:true};
  const waiting = applyCommand(s,{...order,path}).nextState;
  const replaced = applyCommand(waiting,{...order,path:path.slice(0,2)}).nextState;
  expect(replaced.units[unit.id]!.march!.path).toEqual(path.slice(0,2));
  const cancelled = applyCommand(replaced,{type:'CANCEL_MOVE',unitId:unit.id}).nextState;
  expect(nextTurn(cancelled).units[unit.id]!.pos).toEqual(unit.pos);
  waiting.units.guard = {...unit,id:'guard',ownerCivId:'civ_egypt',pos:path[1]!};
  const stopped = nextTurn(waiting);
  expect(stopped.units[unit.id]!.pos).toEqual(path[0]);
  expect(stopped.units[unit.id]!.march).toBeUndefined();
  expect(stopped.units.guard!.hp).toBe(unit.hp);
});

it('keeps the original group together at the slowest pace without collecting bystanders', () => {
  const {s,unit,path} = road();
  s.units.rider = {...unit,id:'rider',typeId:'horseman',movesLeft:2};
  s.units.bystander = {...unit,id:'bystander',pos:path[1]!};
  const result = applyCommand(s,{type:'MOVE_UNIT',unitId:'rider',moveStack:true,path,queue:true}).nextState;
  expect(result.units.rider!.pos).toEqual(path[1]);
  const moved = nextTurn(result);
  expect(moved.units.rider!.pos).toEqual(path[3]);
  expect(moved.units[unit.id]!.pos).toEqual(path[3]);
  expect(moved.units.bystander!.pos).toEqual(path[1]);
  const cancelled = applyCommand(moved,{type:'CANCEL_MOVE',unitId:unit.id}).nextState;
  expect(cancelled.units.rider!.march).toBeUndefined();
});

it('estimates uncharted ground without revealing a mountain and stops when it reaches the obstruction', () => {
  const {s,unit,path} = road();
  const human = s.civs.find(c => c.isHuman)!;
  human.visibleBitset.fill(0);
  human.exploredBitset.fill(0);
  unit.movesLeft = 0;
  const target = path[0]!;
  s.map.tiles[getTileIndex(target.x,target.y,s.map.width)]!.terrain = 'mountain';
  expect(findPath(s,unit.id,target,human)?.path).toEqual([target]);
  expect(routeTurns(s,[unit],[target])).toEqual([2]);
  const queued = applyCommand(s,{type:'MOVE_UNIT',unitId:unit.id,path:[target],queue:true}).nextState;
  const stopped = nextTurn(queued).units[unit.id]!;
  expect(stopped.pos).toEqual(unit.pos);
  expect(stopped.march).toBeUndefined();
  expect(stopped.movesLeft).toBe(1);
});
