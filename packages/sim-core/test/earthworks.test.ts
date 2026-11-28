import { expect, it } from 'vitest';
import { UNITS_BY_ID } from '@meridian/content';
import { applyCommand, getNeighbors8, getTileIndex, getTileMoveCost, restoreGameState, runAiTurn, terraformPlots } from '../src/index.js';
import { established } from './established.js';

function survey() {
  const state = established(2026);
  const civ = state.civs[0]!;
  const city = Object.values(state.cities).find(c => c.ownerCivId === civ.id)!;
  const index = state.map.tiles.findIndex(t => t.ownerCityId === city.id &&
    (t.x !== city.pos.x || t.y !== city.pos.y) && !t.hasRuins && !t.hasVillage && !t.hasBarbarianCamp);
  const tile = state.map.tiles[index]!;
  Object.assign(tile, {terrain:'mountain', resource:'iron', hasRiver:true, hasRoad:false});
  civ.era = 3;
  civ.gold = 600;
  const order = {type:'TERRAFORM_TILE', cityId:city.id, tile:{x:tile.x,y:tile.y}, from:'mountain'} as const;
  return {state,civ,city,index,tile,order};
}

it('requires Industrialization, funds, city ownership, and a clear site', () => {
  const {state,civ,city,tile,order} = survey();
  const rejected = () => {
    const result = applyCommand(state, order);
    expect(result.events[0]?.type).toBe('COMMAND_REJECTED');
    expect(result.nextState).toBe(state);
  };
  rejected();
  civ.unlockedTechs.push('industrialization');
  civ.gold = 399;
  rejected();
  civ.gold = 400;
  for (const key of ['hasRuins','hasVillage','hasBarbarianCamp'] as const) {
    tile[key] = true;
    rejected();
    tile[key] = false;
  }
  tile.ownerCityId = null;
  rejected();
  tile.ownerCityId = city.id;
  tile.ownerCivId = state.civs[1]!.id;
  rejected();
  tile.ownerCivId = civ.id;
  const guard = Object.values(state.units)[0]!;
  guard.pos = {...order.tile};
  guard.ownerCivId = 'civ_barbarians';
  rejected();
  guard.ownerCivId = civ.id;
  city.pos = {...order.tile};
  rejected();
});

it('lets an industrial AI open a pass from an isolated city while retaining a reserve', () => {
  const {state, civ, city} = survey();
  civ.unlockedTechs.push('industrialization');
  civ.visibleBitset.fill(-1);
  const {width, height, tiles} = state.map;
  const ring = getNeighbors8(city.pos, width, height);
  for (const p of ring) {
    const peak = tiles[getTileIndex(p.x, p.y, width)]!;
    peak.terrain = 'mountain';
    for (const q of getNeighbors8(p,width,height)) {
      if (!ring.some(r => q.x === r.x && q.y === r.y))
        tiles[getTileIndex(q.x, q.y, width)]!.terrain = 'plains';
    }
  }
  civ.gold = 600;
  expect(runAiTurn(state).events.some(e => e.type === 'TILE_TERRAFORMED')).toBe(false);
  civ.gold = 1000;
  const result = runAiTurn(state);
  expect(result.events.filter(e => e.type === 'TILE_TERRAFORMED')).toMatchObject([
    {cityId:city.id, from:'mountain', to:'hills', gold:400},
  ]);
});

it('charges once per stage, opens the pass, keeps deposits and roads, and survives reload', () => {
  const {state,civ,city,tile,index,order} = survey();
  civ.unlockedTechs.push('industrialization');
  const pass = applyCommand(state,order);
  expect(pass.events[0]).toMatchObject({type:'TILE_TERRAFORMED', from:'mountain', to:'hills', gold:400});
  const hills = pass.nextState.map.tiles[index]!;
  expect(pass.nextState.civs[0]!.gold).toBe(200);
  expect(hills).toMatchObject({terrain:'hills',resource:'iron',hasRiver:true});
  expect(tile.terrain).toBe('mountain');
  expect(getTileMoveCost(tile, UNITS_BY_ID.warrior!, civ.unlockedTechs)).toBeNull();
  expect(getTileMoveCost(hills, UNITS_BY_ID.warrior!, civ.unlockedTechs)).toBe(2);
  expect(applyCommand(pass.nextState,order).events[0]?.type).toBe('COMMAND_REJECTED');
  hills.improvement = 'mine';
  hills.hasRoad = true;
  const level = applyCommand(pass.nextState,{...order,from:'hills'});
  const loaded = restoreGameState(structuredClone(level.nextState));
  expect(loaded.map.tiles[index]).toMatchObject({terrain:'plains',resource:'iron',hasRiver:true,hasRoad:true});
  expect(loaded.map.tiles[index]?.improvement).toBeUndefined();
  expect(loaded.civs[0]?.gold).toBe(0);
  expect(civ.gold).toBe(600);
  expect(hills.improvement).toBe('mine');
  expect(terraformPlots(loaded,loaded.cities[city.id]!).some(p => p.tile === loaded.map.tiles[index])).toBe(false);
});
