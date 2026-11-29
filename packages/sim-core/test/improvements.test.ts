import { expect, it } from 'vitest';
import { IMPROVEMENTS, RESOURCE_LIST } from '@meridian/content';
import { applyCommand, availableResource, cityWorkforce, depositCopies, foodToGrow, getTileIndex, growthPlots, improvementRecommendations, pairKey, rebuildBorders, restoreGameState, runAiTurn, tileYields } from '../src/index.js';
import { established } from './established.js';

it('provides a matching improvement for every tradeable resource and keeps disconnected deposits out of supply', () => {
  const state = established(42), city = state.cities.city_rome_1!, civ = state.civs[0]!;
  city.pendingImprovements = 1;
  const tile = state.map.tiles[getTileIndex(city.pos.x + 1, city.pos.y, state.map.width)]!;
  Object.assign(tile, {hasRuins:false, hasVillage:false, hasBarbarianCamp:false, connectedResource:false});
  for (const resource of RESOURCE_LIST.filter(r => r.category !== 'bonus')) {
    if (resource.revealTech) civ.unlockedTechs.push(resource.revealTech);
    tile.resource = resource.id;
    tile.terrain = resource.validTerrains[0]!;
    const choices = IMPROVEMENTS.filter(i => i.resources.includes(resource.id));
    expect(choices).toHaveLength(1);
    const choice = growthPlots(state, city).find(p => p.tile === tile)!;
    expect(choice.improvement.id).toBe(choices[0]!.id);
    expect(choice.extraCopies).toBe(1);
    const built = applyCommand(state, {type:'IMPROVE_TILE', cityId:city.id, tile:{x:tile.x,y:tile.y}});
    expect(built.events[0]?.type).toBe('TILE_IMPROVED');
    expect(built.nextState.civs[0]!.resources).toEqual(civ.resources);
  }
});

it('farms an unworked Spices deposit and trades a spare while keeping the domestic luxury', () => {
  const state = established(42), city = state.cities.city_rome_1!;
  const owner = state.civs[0]!, rival = state.civs[1]!;
  city.pendingImprovements = 2;
  city.cultureTotal = 300;
  for (const t of state.map.tiles) t.resource = null;
  const pos = {x:city.pos.x + 2, y:city.pos.y};
  const index = getTileIndex(pos.x, pos.y, state.map.width), tile = state.map.tiles[index]!;
  Object.assign(tile, {terrain:'forest', resource:'spices', improvement:'trading_post', hasRuins:false, hasVillage:false, hasBarbarianCamp:false});
  const other = state.map.tiles[getTileIndex(city.pos.x + 1, city.pos.y, state.map.width)]!;
  other.terrain = 'grassland';
  city.population = 1;
  city.lockedTiles = [{x:other.x, y:other.y}];
  rebuildBorders(state);
  state.diplomacy[pairKey(owner.id, rival.id)] = {met:true, status:'peace', contested:0, deals:[]};
  const cmd = {type:'IMPROVE_TILE', cityId:city.id, tile:pos} as const;
  const result = applyCommand(state, cmd);
  expect(result.events[0]).toMatchObject({type:'TILE_IMPROVED', improvement:'farm'});
  const improved = result.nextState;
  expect(availableResource(state, owner.id, 'spices')).toBe(1);
  expect(tile.improvement).toBe('trading_post');
  expect(availableResource(improved, owner.id, 'spices')).toBe(2);
  const workforce = cityWorkforce(improved, improved.cities[city.id]!);
  expect(workforce.plots.slice(0, workforce.workers).some(p => p.tile.resource === 'spices')).toBe(false);
  expect(applyCommand(improved, cmd).events[0]?.type).toBe('COMMAND_REJECTED');
  const saved = structuredClone(improved);
  saved.civs[0]!.resources!.spices = 1;
  expect(restoreGameState(saved).civs[0]!.resources!.spices).toBe(2);
  expect(saved.civs[0]!.resources!.spices).toBe(1);
  const deal = applyCommand(improved, {type:'TRADE_DEAL', civId:owner.id, targetCivId:rival.id,
    offer:{gold:0, resources:['spices']}, request:{gold:0, resources:[]}});
  const traded = deal.nextState;
  rebuildBorders(traded);
  expect(availableResource(traded, owner.id, 'spices')).toBe(1);
  expect(availableResource(traded, rival.id, 'spices')).toBe(1);
  expect(cityWorkforce(traded, traded.cities[city.id]!).happyCap).toBe(workforce.happyCap);
  traded.map.tiles[index]!.resource = null;
  rebuildBorders(traded);
  expect(availableResource(traded, rival.id, 'spices')).toBe(0);
});

it('requires discovery to mine mountain Iron and keeps bonus deposits out of trade supply', () => {
  const state = established(42), city = state.cities.city_rome_1!, civ = state.civs[0]!;
  city.pendingImprovements = 1;
  const tile = state.map.tiles[getTileIndex(city.pos.x + 1, city.pos.y, state.map.width)]!;
  Object.assign(tile, {terrain:'mountain', resource:'iron', hasRuins:false, hasVillage:false, hasBarbarianCamp:false});
  civ.unlockedTechs = [];
  rebuildBorders(state);
  expect(growthPlots(state, city).some(p => p.tile === tile)).toBe(false);
  civ.unlockedTechs.push('iron_working');
  rebuildBorders(state);
  expect(growthPlots(state, city).find(p => p.tile === tile)?.improvement.id).toBe('mine');
  const improved = applyCommand(state, {type:'IMPROVE_TILE', cityId:city.id, tile:{x:tile.x,y:tile.y}}).nextState;
  expect(availableResource(improved, civ.id, 'iron')).toBe(availableResource(state, civ.id, 'iron') + 1);
  expect(depositCopies({...tile, resource:'wheat', improvement:'farm'})).toBe(0);
});

it('recommends eligible sites by yield and staffing, and retires spent choices', () => {
  const state = established(42), city = state.cities.city_rome_1!;
  city.pendingImprovements = 1;
  for (const tile of state.map.tiles) tile.ownerCityId = null;
  for (const [i, terrain] of (['grassland','grassland','forest','desert'] as const).entries()) {
    const tile = state.map.tiles[getTileIndex(city.pos.x + (i % 3) - 1, city.pos.y + (i < 3 ? -1 : 1), state.map.width)]!;
    Object.assign(tile, {terrain, ownerCityId:city.id, resource:null, hasRuins:false, hasVillage:false, hasBarbarianCamp:false});
    if (!i) city.lockedTiles = [{x:tile.x,y:tile.y}];
  }
  const picks = improvementRecommendations(state, city);
  expect(picks.map(p => p.office).sort()).toEqual(['attitude','military','trade']);
  const farm = picks.find(p => p.office === 'attitude')!;
  expect(farm.tile).toMatchObject(city.lockedTiles[0]!);
  expect(farm.reason).toContain('already works');
  expect(picks.find(p => p.office === 'military')!.reason).toContain('Assign a citizen');
  city.focus = 'trade';
  expect(improvementRecommendations(state, city)[0]!.office).toBe('trade');
  const {x,y} = farm.tile;
  const next = applyCommand(state,{type:'IMPROVE_TILE',cityId:city.id,tile:{x,y}}).nextState;
  expect(improvementRecommendations(next,next.cities[city.id]!)).toEqual([]);
});

it('banks growth until its owner chooses an eligible tile and saves the extra yield on the land', () => {
  let state = established(42);
  const city = state.cities.city_rome_1!;
  expect(growthPlots(state, city)).toEqual([]);
  city.foodProgress = foodToGrow(city.population) + 2;
  state = applyCommand(state, { type: 'END_TURN', civId: city.ownerCivId }).nextState;
  expect(state.cities[city.id]!.pendingImprovements).toBe(1);
  const pick = growthPlots(state, state.cities[city.id]!)[0]!;
  const tile = { x: pick.tile.x, y: pick.tile.y };
  const cmd = { type: 'IMPROVE_TILE', cityId: city.id, tile } as const;
  expect(applyCommand(state, cmd).events[0]?.type).toBe('COMMAND_REJECTED');
  state = restoreGameState(structuredClone(state));
  while (!state.civs[state.activeCivIndex]!.isHuman) state = runAiTurn(state).nextState;
  expect(applyCommand(state, { ...cmd, tile: city.pos }).events[0]?.type).toBe('COMMAND_REJECTED');
  const result = applyCommand(state, cmd);
  expect(result.events).toEqual([{type: 'TILE_IMPROVED', cityId: city.id, tile, improvement: pick.improvement.id}]);
  const next = restoreGameState(structuredClone(result.nextState)), index = getTileIndex(tile.x, tile.y, state.map.width);
  expect(state.map.tiles[index]!.improvement).toBeUndefined();
  expect(next.cities[city.id]!.pendingImprovements).toBe(0);
  expect(next.map.tiles[index]!.improvement).toBe(pick.improvement.id);
  const before = tileYields(state.map.tiles[index]!, state.civs[0]!);
  const after = tileYields(next.map.tiles[index]!, next.civs[0]!);
  expect(after[pick.improvement.yield]).toBe(before[pick.improvement.yield] + pick.improvement.bonus);
  expect(cityWorkforce(next, next.cities[city.id]!).plots[0]!.tile).toBe(next.map.tiles[index]);
  expect(applyCommand(next, cmd).events[0]?.type).toBe('COMMAND_REJECTED');
});

it('extends contiguous improvements across the map seam and respects revealed resources and blocked plots', () => {
  const state = established(7, 28, 28, 2);
  const city = state.cities.city_rome_1!, civ = state.civs[0]!, width = state.map.width;
  city.pos = { x: 0, y: 10 };
  city.pendingImprovements = 2;
  for (const t of state.map.tiles) t.ownerCityId = t.ownerCivId = null;
  const plot = (x: number) => state.map.tiles[getTileIndex(x, 10, width)]!;
  for (const t of [plot(0), plot(-1), plot(-2)]) Object.assign(t, {
    terrain: 'plains', ownerCityId: city.id, ownerCivId: civ.id, resource: null, hasRuins: false, hasBarbarianCamp: false,
  });
  plot(-1).resource = 'iron';
  civ.unlockedTechs = [];
  expect(growthPlots(state, city).map(p => p.improvement.id)).toEqual(['farm']);
  civ.unlockedTechs.push('iron_working');
  expect(growthPlots(state, city).map(p => p.improvement.id)).toEqual(['mine']);
  const next = applyCommand(state, {type: 'IMPROVE_TILE', cityId: city.id, tile: {x: width - 1, y: 10}}).nextState;
  const duplicate = applyCommand(next, {type: 'IMPROVE_TILE', cityId: city.id, tile: {x: width - 1, y: 10}});
  expect(duplicate.events[0]?.type).toBe('COMMAND_REJECTED');
  expect(duplicate.nextState.cities[city.id]!.pendingImprovements).toBe(1);
  const choices = () => growthPlots(next, next.cities[city.id]!);
  expect(choices().map(p => p.tile.x)).toEqual([width - 2]);
  const outer = next.map.tiles[getTileIndex(-2, 10, width)]!;
  outer.hasRuins = true;
  expect(choices()).toHaveLength(0);
  outer.hasRuins = false;
  outer.terrain = 'mountain';
  expect(choices()).toHaveLength(0);
  outer.terrain = 'coast';
  expect(choices()[0]!.improvement.id).toBe('fishery');
});

it('lets rivals spend their own growth through ordinary orders and keeps the human choice pending', () => {
  const state = established(42, 36, 36, 3);
  const human = state.cities.city_rome_1!;
  human.pendingImprovements = 1;
  state.activeCivIndex = 1;
  const rival = Object.values(state.cities).find(c => c.ownerCivId === state.civs[1]!.id)!;
  rival.pendingImprovements = 2;
  const result = runAiTurn(state);
  const built = result.events.filter(e => e.type === 'TILE_IMPROVED');
  expect(built).toHaveLength(2);
  expect(built.every(e => e.cityId === rival.id)).toBe(true);
  expect(result.nextState.cities[human.id]!.pendingImprovements).toBe(1);
  expect(result.nextState.map.tiles.filter(t => t.improvement)).toHaveLength(2);
});
