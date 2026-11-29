import {CARAVANS} from '@meridian/content';
import {expect,it} from 'vitest';
import {ECONOMIC_TARGET,advanceCaravans, applyCommand, caravanService, caravanDestinations, caravanFleet, railwayQuote, findPath, getReachableTiles, routeTurns, getTileIndex, pairKey, rebuildBorders, restoreGameState, setBit} from '../src/index.js';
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
    else expect(delivery).toMatchObject({food:foreign?0:6,gold:foreign?12:0,hostGold:foreign?4:0});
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

it('uses completed rail until coal is lost, then continues by wagon without removing track', () => {
  const {state,home,dest,civ} = market();
  civ.unlockedTechs.push('currency','steam_power','railroads');
  home.caravans = 1;
  const path = caravanDestinations(state,home)[0]!.path;
  const [a,b,c] = path.map(i => state.map.tiles[i]!);
  a!.resource = 'coal';
  dest.ownerCivId = civ.id;
  rebuildBorders(state);
  b!.ownerCivId = null;
  home.tradeRoutes = [{path,partnerId:civ.id,originOwner:civ.id,destinationId:dest.id,step:0}];
  expect(caravanService(state,civ.id,path)).toMatchObject({train:false,turns:4});
  advanceCaravans(state,home);
  expect(b!.hasRailroad).toBe(false);
  advanceCaravans(state,home);
  rebuildBorders(state);
  for (const tile of [a,b,c]) tile!.hasRailroad = true;
  expect(caravanService(state,civ.id,path,2)).toMatchObject({train:true,turns:1});
  const before = home.foodProgress;
  expect(advanceCaravans(state,home)).toContainEqual(expect.objectContaining({status:'returned',food:6,freight:true}));
  expect(home.foodProgress).toBe(before + 6);
  expect(home.tradeRoutes[0]!.step).toBe(0);
  c!.roadLinks = 0;
  expect(caravanService(state,civ.id,path).train).toBe(false);
  c!.roadLinks = 1;
  b!.hasBarbarianCamp = true;
  expect(advanceCaravans(state,home)).toContainEqual(expect.objectContaining({status:'interrupted'}));
  expect(home.foodProgress).toBe(before + 6);
  b!.hasBarbarianCamp = false;
  civ.resources = {};
  expect(caravanService(state,civ.id,path)).toMatchObject({train:false,turns:4});
});

it('chooses the connected rail detour and stops at the destination on an odd-length run', () => {
  const {state,civ,home,dest} = market();
  civ.unlockedTechs.push('railroads');
  civ.resources = {coal:1};
  const w = state.map.width;
  const rail = [[0,10],[0,9],[-1,9],[-2,10]].map(([x,y]) => getTileIndex(x!,y!,w));
  const links = [1<<6,(1<<2)|(1<<4),(1<<0)|(1<<3),1<<7];
  rail.forEach((idx,i) => {
    Object.assign(state.map.tiles[idx]!,{terrain:'plains',hasRoad:true,hasRailroad:true,roadLinks:links[i]});
    setBit(civ.exploredBitset,idx);
  });
  const path = caravanDestinations(state,home)[0]!.path;
  expect(path).toEqual(rail);
  expect(caravanService(state,civ.id,path)).toMatchObject({train:true,turns:2});
  home.tradeRoutes = [{path,partnerId:dest.ownerCivId,originOwner:civ.id,destinationId:dest.id,step:0}];
  for (const step of [3,0]) {
    const events = advanceCaravans(state,home);
    const traveled = step === 3 ? rail : rail.slice().reverse();
    expect(events).toContainEqual({type:'FREIGHT_MOVED',cityId:home.id,destinationId:dest.id,tiles:traveled});
    expect(home.tradeRoutes[0]!.step).toBe(step);
    expect(events.some(e => e.type === 'CARAVAN_ROUTE' && e.status === 'returned')).toBe(step===0);
  }
});

it('commissions a paved international corridor and pays only for track actually built', () => {
  const {state,home,dest,civ} = market(), width = state.map.width;
  const price = CARAVANS.railGoldPerTile;
  dest.pos = {x:6,y:10};
  const path = Array.from({length:7},(_,x) => getTileIndex(x,10,width));
  for (const i of path) Object.assign(state.map.tiles[i]!,{terrain:'plains',hasRoad:false,resource:null});
  state.map.tiles[path[0]!]!.resource = 'coal';
  civ.unlockedTechs.push('currency','steam_power','railroads');
  civ.gold = 100;
  home.caravans = 1;
  home.tradeRoutes = [{path,partnerId:dest.ownerCivId,originOwner:civ.id,destinationId:dest.id,step:0}];
  rebuildBorders(state);
  const order = {type:'COMMISSION_RAILWAY',cityId:home.id,destinationId:dest.id} as const;
  expect(applyCommand(state,order).events[0]).toMatchObject({type:'COMMAND_REJECTED',reason:expect.stringContaining('road')});
  for (let i=0;i<6;i++) advanceCaravans(state,home);
  expect(path.every(i => !state.map.tiles[i]!.hasRailroad)).toBe(true);
  const next = applyCommand(state,order).nextState, city = next.cities[home.id]!, sponsor = next.civs[0]!;
  expect(home.tradeRoutes[0]!.buildingRail).toBeUndefined();
  expect(city.tradeRoutes![0]!.buildingRail).toBe(true);
  const aiState = structuredClone(next), ai = aiState.civs[0]!, aiCity = aiState.cities[home.id]!;
  ai.unlockedTechs.push('economics');
  ai.isHuman = false;
  ai.gold = ECONOMIC_TARGET;
  advanceCaravans(aiState,aiCity);
  expect(aiCity.tradeRoutes![0]!.buildingRail).toBe(true);
  expect(aiState.map.tiles.some(t => t.hasRailroad)).toBe(false);
  ai.gold += price;
  advanceCaravans(aiState,aiCity);
  expect(aiState.map.tiles.filter(t => t.hasRailroad)).toHaveLength(1);
  expect(ai.gold).toBe(ECONOMIC_TARGET);
  expect(applyCommand(next,order).events[0]?.type).toBe('COMMAND_REJECTED');
  expect(restoreGameState(structuredClone(next)).cities[home.id]!.tradeRoutes![0]!.buildingRail).toBe(true);
  expect(railwayQuote(next,city,city.tradeRoutes![0]!)).toMatchObject({remaining:7,gold:7*price});
  sponsor.gold = price;
  advanceCaravans(next,city);
  expect(sponsor.gold).toBe(0);
  advanceCaravans(next,city);
  expect(next.map.tiles.filter(t => t.hasRailroad)).toHaveLength(1);
  sponsor.gold = 100;
  sponsor.resources = {};
  advanceCaravans(next,city);
  expect(next.map.tiles.filter(t => t.hasRailroad)).toHaveLength(1);
  sponsor.resources = {coal:1};
  const recalled = applyCommand(next,{...order,type:'RECALL_CARAVAN'}).nextState;
  advanceCaravans(recalled,recalled.cities[home.id]!);
  expect(recalled.map.tiles.filter(t => t.hasRailroad)).toHaveLength(1);
  const lastTile = next.map.tiles[path.at(-1)!]!;
  expect(lastTile.ownerCivId).toBe(dest.ownerCivId);
  next.map.tiles[path[3]!]!.hasRailroad = true; // Reuse existing track at a crossing.
  for (let i=0;i<4;i++) advanceCaravans(next,city);
  expect(lastTile.hasRailroad).toBe(false);
  expect(advanceCaravans(next,city)).toContainEqual({...order,type:'RAILWAY_WORK',status:'complete'});
  expect(city.tradeRoutes![0]!.buildingRail).toBe(false);
  expect(caravanService(next,civ.id,path)).toMatchObject({train:true,speed:4});
  expect(next.map.tiles.filter(t => t.hasRailroad)).toHaveLength(7);
  // One foreign delivery paid for the six-step round trip during construction.
  expect(sponsor.gold).toBe(100 - 5*price + 6 + 6*CARAVANS.foreignGoldPerTile);
  const saved = restoreGameState(structuredClone(next));
  expect(path.every(i => saved.map.tiles[i]!.hasRailroad)).toBe(true);
});

it('moves six connected rail steps for one move in previews and actual orders', () => {
  const {state,home,dest,civ} = market(), width=state.map.width;
  dest.pos={x:12,y:10};
  const unit=Object.values(established(2026).units).find(u => u.typeId==='warrior')!;
  state.units[unit.id]={...unit,ownerCivId:civ.id,pos:{...home.pos},movesLeft:1};
  civ.visibleBitset.fill(-1);
  civ.exploredBitset.fill(-1);
  for (let x=0;x<=6;x++) Object.assign(state.map.tiles[getTileIndex(x,10,width)]!,
    {terrain:'plains',hasRoad:true,hasRailroad:true,roadLinks:(x>0?16:0)|(x<6?1:0)});
  const goal={x:6,y:10}, path=findPath(state,unit.id,goal)!;
  expect(path.totalCost).toBe(1);
  expect(getReachableTiles(state,unit.id).get('6,10')?.cost).toBe(1);
  expect(routeTurns(state,[state.units[unit.id]!],path.path)).toEqual([1,1,1,1,1,1]);
  expect(applyCommand(state,{type:'MOVE_UNIT',unitId:unit.id,path:path.path}).nextState.units[unit.id]).toMatchObject({pos:goal,movesLeft:0});
  state.map.tiles[getTileIndex(3,10,width)]!.roadLinks = 16;
  expect(findPath(state,unit.id,goal)!.totalCost).toBeGreaterThan(1);
  expect(getReachableTiles(state,unit.id).has('6,10')).toBe(false);
});
