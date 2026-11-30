import { expect, it } from 'vitest';
import {applyCommand, findPath, getReachableTiles, getTileIndex, restoreGameState, routeTurns, type GameState} from '../src/index.js';
import {established} from './established.js';

function road() {
  const s = established(2026);
  const unit = s.units.unit_rome_warrior_1!;
  unit.pos = {x:s.map.width - 1, y:8};
  const path = [0,1,2,3,4].map(x => ({x,y:8}));
  for (const p of [unit.pos, ...path]) {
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

it.each(['rifleman','infantry'])('marches a %s army across a ridge one peak per turn, including after reload', typeId => {
  const {s,unit,path} = road();
  Object.assign(unit,{typeId,isArmy:true});
  const ridge = path.slice(0,3);
  for (const pos of ridge.slice(0,2)) Object.assign(s.map.tiles[getTileIndex(pos.x,pos.y,s.map.width)]!,{
    terrain:'mountain',hasRoad:true,hasRailroad:true,
  });
  expect(getReachableTiles(s,unit.id).get('0,8')).toMatchObject({cost:1,isAttackTarget:false});
  expect(getReachableTiles(s,unit.id).has('1,8')).toBe(false);
  expect(routeTurns(s,[unit],ridge)).toEqual([1,2,3]);
  const first = applyCommand(s,{type:'MOVE_UNIT',unitId:unit.id,path:ridge,queue:true}).nextState;
  expect(first.units[unit.id]).toMatchObject({pos:ridge[0],movesLeft:0});
  const second = nextTurn(restoreGameState(JSON.parse(JSON.stringify(first))));
  expect(second.units[unit.id]).toMatchObject({pos:ridge[1],movesLeft:0});
  expect(nextTurn(second).units[unit.id]!.pos).toEqual(ridge[2]);
});

it('routes a mixed column around known mountains and stops the whole column at an uncharted peak', () => {
  const {s,unit,path} = road();
  unit.typeId = 'rifleman';
  const escort = s.units.escort = {...unit,id:'escort',typeId:'settler'};
  const group = [unit,escort], peak = path[0]!, beyond = path[1]!;
  const tile = (x:number,y:number) => s.map.tiles[getTileIndex(x,y,s.map.width)]!;
  tile(0,8).terrain = 'mountain';
  tile(0,9).terrain = 'ocean';
  Object.assign(tile(0,7),{terrain:'plains',hasBarbarianCamp:false});
  const human = s.civs[0]!;
  expect(findPath(s,unit.id,peak,human)?.path).toEqual([peak]);
  expect(findPath(s,unit.id,peak,human,group)).toBeNull();
  expect(findPath(s,unit.id,beyond,human,group)?.path).toEqual([{x:0,y:7},beyond]);
  expect(getReachableTiles(s,unit.id,group).has('0,8')).toBe(false);
  expect(routeTurns(s,group,[peak])).toEqual([]);
  const order = {type:'MOVE_UNIT' as const,unitId:unit.id,moveStack:true,path:[peak],queue:true};
  expect(applyCommand(s,order).events[0]?.type).toBe('COMMAND_REJECTED');
  human.exploredBitset.fill(0);
  human.visibleBitset.fill(0);
  expect(findPath(s,unit.id,peak,human,group)?.path).toEqual([peak]);
  expect(routeTurns(s,group,[peak])).toEqual([1]);
  expect(applyCommand(s,order).nextState.units.escort!.pos).toEqual(escort.pos);
});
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
  s.units.rider = {...unit,id:'rider',typeId:'settler',movesLeft:2};
  s.units.bystander = {...unit,id:'bystander',typeId:'settler',pos:path[1]!};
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

it('rallies dispersed units independently, persists spent-unit orders, and leaves bystanders alone', () => {
  const {s,unit,path} = road();
  const target = path.at(-1)!;
  s.units.rider = {...unit,id:'rider',typeId:'horseman',pos:path[1]!,movesLeft:0};
  s.units.ship = {...unit,id:'ship',typeId:'galley',pos:{x:6,y:8}};
  s.map.tiles[getTileIndex(6,8,s.map.width)]!.terrain = 'coast';
  const cmd = {type:'RALLY_UNITS' as const,target,unitIds:[unit.id,'rider','ship']};
  const res = applyCommand(s,cmd);
  expect(res.events.at(-1)).toMatchObject({type:'RALLY_ORDERED',moving:[unit.id,'rider'],blocked:['ship']});
  expect(res.nextState.units.rider!.pos).toEqual(path[1]);
  expect(unit.march).toBeUndefined();
  let next = restoreGameState(JSON.parse(JSON.stringify(res.nextState)));
  for (let i=0;i<5;i++) next = nextTurn(next);
  expect(next.units[unit.id]!.pos).toEqual(target);
  // Field 1UPT stages the second combat unit on an adjacent open tile rather than stacking.
  expect(Math.max(Math.abs(next.units.rider!.pos.x - target.x), Math.abs(next.units.rider!.pos.y - target.y))).toBe(1);
  expect(next.units.ship!.pos).toEqual(s.units.ship!.pos);
  expect(applyCommand(s,{...cmd,unitIds:[unit.id,'civ_egypt_settler']}).nextState).toBe(s);
});

it('stages outside a foreign city and never initiates combat', () => {
  const {s,unit,path} = road();
  const city = Object.values(established(2026).cities)[0]!;
  const target = path[1]!;
  s.cities[city.id] = {...city,pos:target,ownerCivId:'civ_egypt',seenBy:[unit.ownerCivId]};
  unit.movesLeft = 3;
  const res = applyCommand(s,{type:'RALLY_UNITS',unitIds:[unit.id],target});
  expect(res.events.at(-1)).toMatchObject({type:'RALLY_ORDERED',arrived:[unit.id]});
  expect(res.nextState.units[unit.id]!.pos).toEqual(path[0]);
  expect(res.nextState.cities[city.id]!.ownerCivId).toBe('civ_egypt');
  expect(res.events.some(e => e.type === 'COMBAT_RESOLVED')).toBe(false);
});

it('rallies a ship to a coastal approach while land forces enter their own city', () => {
  const {s,unit,path} = road();
  const city = Object.values(established(2026).cities)[0]!;
  const target = path[1]!;
  s.cities[city.id] = {...city,ownerCivId:unit.ownerCivId,pos:target};
  for (const tile of s.map.tiles) tile.terrain = 'plains';
  for (const x of [0,1]) s.map.tiles[getTileIndex(x,9,s.map.width)]!.terrain = 'coast';
  s.units.ship = {...unit,id:'ship',typeId:'galley',pos:{x:0,y:9},movesLeft:2};
  const res = applyCommand(s,{type:'RALLY_UNITS',unitIds:[unit.id,'ship'],target});
  expect(res.nextState.units[unit.id]!.pos).toEqual(target);
  expect(res.nextState.units.ship!.pos).toEqual({x:0,y:9});
  expect(res.events.at(-1)).toMatchObject({type:'RALLY_ORDERED',arrived:[unit.id,'ship']});
});
