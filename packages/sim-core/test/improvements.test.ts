import { expect, it } from 'vitest';
import { applyCommand, cityWorkforce, foodToGrow, getTileIndex, growthPlots, improvementRecommendations, restoreGameState, runAiTurn, tileYields } from '../src/index.js';
import { established } from './established.js';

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
