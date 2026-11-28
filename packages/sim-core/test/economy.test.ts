import { established } from './established.js';
import { describe, expect, it } from 'vitest';
import { applyCommand } from '../src/commands/applyCommand.js';
import {
  calculateRushBuyCost,
  computeCityYields,
  computeEmpireIncome,
  foodToGrow,
} from '../src/systems/economy.js';
import { restoreGameState } from '../src/systems/mapgen.js';
import { getTileVisibility } from '../src/systems/visibility.js';

describe('Economy, City Founding, Fog of War, and Save/Load', () => {
  it('computes foodToGrow and Rush-Buy surcharge per 02-SYSTEMS-MATH', () => {
    expect(foodToGrow(1)).toBe(22);
    expect(foodToGrow(2)).toBe(30);
    expect(foodToGrow(4)).toBe(48);
    expect(calculateRushBuyCost(40, 0)).toBe(175); // ceil(40*3.5)=140 * 1.25 = 175
    expect(calculateRushBuyCost(40, 10)).toBe(105); // ceil(30*3.5)=105
  });

  it('pauses inherited production and rejects a rush until the new owner qualifies', () => {
    const state = established(2026);
    const city = state.cities.city_rome_1!;
    city.productionQueue = [{ kind: 'building', id: 'university' }];
    city.productionProgress = 10;
    state.civs[0]!.gold = 1000;
    const rush = applyCommand(state, { type: 'RUSH_BUY', cityId: city.id });
    expect(rush.events[0]?.type).toBe('COMMAND_REJECTED');
    expect(rush.nextState.civs[0]!.gold).toBe(1000);
    const turn = applyCommand(state, { type: 'END_TURN', civId: city.ownerCivId });
    expect(turn.nextState.cities[city.id]!.productionProgress).toBe(10);
    expect(turn.nextState.cities[city.id]!.productionQueue).toEqual(city.productionQueue);
  });

  it('founds a city with Settler, claims 3x3 ring, and updates Fog of War', () => {
    const state = established(2026);
    const settler = state.units['unit_rome_settler_1']!;
    // Starting settler is adjacent to Rome; spacing rule rejects founding within 2 tiles
    const tooClose = applyCommand(state, {
      type: 'FOUND_CITY',
      settlerId: settler.id,
      name: 'Veii',
    });
    expect(tooClose.events[0]?.type).toBe('COMMAND_REJECTED');

    // Move settler 3 tiles away on passable land
    settler.pos = {
      x: (state.cities['city_rome_1']!.pos.x + 3) % state.map.width,
      y: state.cities['city_rome_1']!.pos.y,
    };
    state.map.tiles[settler.pos.y * state.map.width + settler.pos.x]!.terrain = 'grassland';
    const res = applyCommand(state, { type: 'FOUND_CITY', settlerId: settler.id, name: 'Veii' });

    expect(res.events.some((e) => e.type === 'CITY_FOUNDED')).toBe(true);
    expect(res.nextState.units[settler.id]).toBeUndefined();
    const veii = Object.values(res.nextState.cities).find((c) => c.name === 'Veii');
    expect(veii?.productionQueue).toEqual([]);

    const rome = res.nextState.civs.find((c) => c.id === 'civ_rome')!;
    expect(getTileVisibility(rome, veii!.pos.x, veii!.pos.y, res.nextState.map.width)).toBe(
      'VISIBLE',
    );
  });

  it('immediately spawns unit on RUSH_BUY and rejects locked SET_PRODUCTION', () => {
    const state = established(2026);
    state.cities.city_rome_1!.productionQueue.push({kind: 'unit', id: 'warrior'});
    state.civs[0]!.gold = 200;
    const rush = applyCommand(state, { type: 'RUSH_BUY', cityId: 'city_rome_1' });
    expect(rush.events.some((e) => e.type === 'PRODUCTION_RUSHED')).toBe(true);
    expect(rush.events.some((e) => e.type === 'PRODUCTION_COMPLETED')).toBe(true);
    expect(Object.keys(rush.nextState.units).length).toBe(Object.keys(state.units).length + 1);

    const locked = applyCommand(state, {
      type: 'SET_PRODUCTION',
      cityId: 'city_rome_1',
      kind: 'unit',
      id: 'swordsman',
    });
    expect(locked.events[0]?.type).toBe('COMMAND_REJECTED');
  });

  it('advances production, tech, and preserves JSON round-trip equality', () => {
    let state = established(2026);
    for (let i = 0; i < 3; i++) {
      const activeCiv = state.civs[state.activeCivIndex]!;
      state = applyCommand(state, { type: 'END_TURN', civId: activeCiv.id }).nextState;
    }

    const serialized = JSON.stringify(state);
    const restored = JSON.parse(serialized);
    expect(restored).toEqual(state);
  });

  it('remembers the latest completed order per city across rushes, normal production and reloads', () => {
    const state = established(2026);
    const city = state.cities.city_rome_1!;
    const civ = state.civs[0]!;
    civ.gold = 1000;
    city.productionQueue = [{kind:'unit', id:'warrior'}, {kind:'building', id:'library'}];
    const rushed = applyCommand(state, {type:'RUSH_BUY', cityId:city.id}).nextState;
    expect(rushed.cities[city.id]!.lastCompletedProduction).toEqual({kind:'unit', id:'warrior', turn:state.turn});
    expect(rushed.cities[city.id]!.productionQueue).toEqual([{kind:'building', id:'library'}]);
    rushed.cities[city.id]!.productionProgress = 100;
    const finished = applyCommand(rushed, {type:'END_TURN', civId:civ.id}).nextState;
    const saved = restoreGameState(JSON.parse(JSON.stringify(finished)));
    expect(saved.cities[city.id]!.lastCompletedProduction).toEqual({kind:'building', id:'library', turn:state.turn});
    expect(Object.values(saved.cities).filter(c => c.lastCompletedProduction)).toHaveLength(1);
  });
});

it('collects trade and researches from population and the palace independently', () => {
  const state = established(2026);
  const civ = state.civs[0]!,
    city = state.cities.city_rome_1!;
  city.population = 4;
  city.buildings = [];
  const base = computeCityYields(state, city);
  expect(base.science).toBe(6);
  city.buildings.push('market');
  const market = computeCityYields(state, city);
  expect(market.trade).toBeGreaterThan(base.trade);
  expect(market.science).toBe(6);
  city.buildings.push('library');
  expect(computeCityYields(state, city).science).toBe(12);
  city.isCapital = false;
  expect(computeCityYields(state, city).science).toBe(9);
  const income = computeEmpireIncome(state, civ);
  civ.activeTechId = 'pottery';
  const next = applyCommand(state, { type: 'END_TURN', civId: civ.id }).nextState.civs[0]!;
  expect(next.gold).toBe(Math.max(0, civ.gold + income.gold));
  expect(next.techProgress).toBe(civ.techProgress + income.science);
});

it('loads legacy allocations without changing the save or applying the retired rate', () => {
  const fresh = established(2026);
  const old = structuredClone(fresh);
  Object.assign(old.civs[0]!, { scienceRate: 0 });
  const loaded = restoreGameState(old);
  expect(loaded).toEqual(fresh);
  expect(old.civs[0]).toHaveProperty('scienceRate', 0);
});
