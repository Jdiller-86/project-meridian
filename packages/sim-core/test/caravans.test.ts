import {expect,it} from 'vitest';
import {applyCommand, caravanDestinations, caravanFleet, getTileIndex, pairKey, rebuildBorders, restoreGameState, setBit} from '../src/index.js';
import {established} from './established.js';

function market() {
  const state = established(2026), [home,dest] = Object.values(state.cities);
  home!.pos = {x:0,y:10};
  dest!.pos = {x:state.map.width-2,y:10};
  state.units = {};
  state.cities = {[home!.id]:home!,[dest!.id]:dest!};
  state.diplomacy[pairKey(home!.ownerCivId,dest!.ownerCivId)] = {met:true,status:'peace',contested:0,deals:[]};
  for (const t of state.map.tiles) Object.assign(t,{terrain:'ocean',hasRoad:false,hasBarbarianCamp:false});
  const civ = state.civs[0]!;
  civ.exploredBitset.fill(0);
  for (const x of [0,-1,-2]) {
    const i = getTileIndex(x,10,state.map.width);
    state.map.tiles[i]!.terrain = 'plains';
    setBit(civ.exploredBitset,i);
  }
  rebuildBorders(state);
  return {state, home:home!,dest:dest!,civ};
}

it('reserves empire capacity when a caravan is queued and releases it when the order is removed', () => {
  const {state,home,civ} = market();
  home.productionQueue = [];
  const order = {type:'QUEUE_PRODUCTION', cityId:home.id,kind:'project',id:'caravan'} as const;
  expect(applyCommand(state,order).events[0]?.type).toBe('COMMAND_REJECTED');
  civ.unlockedTechs.push('currency');
  state.cities.second = {...home,id:'second',isCapital:false,population:1,productionQueue:[]};
  const queued = applyCommand(state,order).nextState;
  expect(caravanFleet(queued,civ.id)).toEqual({capacity:1,built:0,queued:1});
  expect(applyCommand(queued,{...order,cityId:'second'}).events[0]?.type).toBe('COMMAND_REJECTED');
  const cancelled = applyCommand(queued,{type:'EDIT_QUEUE',cityId:home.id,index:0,action:'remove'}).nextState;
  expect(applyCommand(cancelled,{...order,cityId:'second'}).events[0]?.type).toBe('QUEUE_CHANGED');
  queued.cities.second!.population = 5;
  expect(caravanFleet(queued,civ.id).capacity).toBe(2);
  queued.civs[0]!.gold = 500;
  const built = applyCommand(queued,{type:'RUSH_BUY',cityId:home.id}).nextState;
  expect(built.cities[home.id]!.caravans).toBe(1);
});

it.each([false,true])('lays each road on passage and pays once on a complete circuit (foreign %s)', foreign => {
  const {state,home,dest,civ} = market();
  if (!foreign) {
    const rivalCapital = {...dest,pos:{x:14,y:10}};
    dest.id = 'domestic-market';
    dest.isCapital = false;
    dest.ownerCivId = civ.id;
    state.cities[rivalCapital.id] = rivalCapital;
    state.cities[dest.id] = dest;
  }
  civ.unlockedTechs.push('currency');
  home.caravans = 1;
  const order = {type:'SEND_CARAVAN',cityId:home.id,destinationId:dest.id} as const;
  let next = applyCommand(state,order).nextState;
  expect(next.cities[home.id]!.tradeRoutes?.[0]?.path).toHaveLength(3);
  expect(applyCommand(next,order).events[0]?.type).toBe('COMMAND_REJECTED');
  expect(state.map.tiles.some(t => t.hasRoad)).toBe(false);
  for (let step=1; step<=4; step++) {
    next.activeCivIndex = 0;
    const result = applyCommand(next,{type:'END_TURN',civId:civ.id});
    if (step === 1) {
      expect(result.nextState.map.tiles.filter(t => t.hasRoad)).toHaveLength(2);
      expect(next.map.tiles.some(t => t.hasRoad)).toBe(false);
      expect(restoreGameState(structuredClone(result.nextState)).cities[home.id]!.tradeRoutes?.[0]?.step).toBe(1);
    }
    const delivery = result.events.find(e => e.type === 'CARAVAN_ROUTE' && e.status === 'returned');
    if (step < 4) expect(delivery).toBeUndefined();
    else expect(delivery).toMatchObject({food:foreign?0:4,gold:foreign?6:0,hostGold:foreign?2:0});
    next = result.nextState;
  }
  expect(next.cities[home.id]!.tradeRoutes![0]!.step).toBe(0);
  next.activeCivIndex = 0;
  const closed = applyCommand(next,foreign ? {type:'DECLARE_WAR',civId:civ.id,targetCivId:dest.ownerCivId} : {...order,type:'RECALL_CARAVAN'}).nextState;
  expect(closed.cities[home.id]!.tradeRoutes).toHaveLength(0);
  expect(closed.cities[home.id]!.caravans).toBe(1);
  rebuildBorders(closed);
  expect(closed.map.tiles.filter(t => t.hasRoad)).toHaveLength(3);
});

it('requires contact, a surveyed continuous land corridor, and a destination in range', () => {
  const {state,home,dest,civ} = market();
  const middle = getTileIndex(-1,10,state.map.width);
  expect(caravanDestinations(state,home)).toHaveLength(1);
  for (const obstacle of ['mountain','coast'] as const) {
    state.map.tiles[middle]!.terrain = obstacle;
    expect(caravanDestinations(state,home)).toHaveLength(0);
  }
  state.map.tiles[middle]!.terrain = 'plains';
  const pair = state.diplomacy[pairKey(civ.id,dest.ownerCivId)]!;
  pair.met = false;
  expect(caravanDestinations(state,home)).toHaveLength(0);
  pair.met = true;
  dest.seenBy = [dest.ownerCivId];
  civ.visibleBitset.fill(0);
  expect(caravanDestinations(state,home)).toHaveLength(0);
  dest.seenBy.push(civ.id);
  expect(caravanDestinations(state,home)).toHaveLength(1);
  civ.exploredBitset.fill(0);
  setBit(civ.exploredBitset,getTileIndex(dest.pos.x,dest.pos.y,state.map.width));
  expect(caravanDestinations(state,home)).toHaveLength(0);
  civ.exploredBitset.fill(-1);
  for (const tile of state.map.tiles) tile.terrain = 'plains';
  dest.pos = {x:13,y:10};
  expect(caravanDestinations(state,home)).toHaveLength(0);
});
